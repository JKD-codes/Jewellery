import * as THREE from 'three';
import { BRAND } from '../config.js';
import { addStudioLights, createRenderer } from '../three/stage.js';
import { createAnchor, FrameMap } from './anchors.js';
import { startGravity, stopGravity, updateGravity } from './gravity.js';
import { loadTracker, TRACKER_FOR } from './trackers.js';

const HINTS = {
  ring: 'Hold up the back of your hand, fingers slightly apart',
  bangle: 'Show the back of your hand and wrist to the camera',
  earring: 'Face the camera and tuck your hair behind your ears',
  necklace: 'Step back so your neck and shoulders are in view',
};

const LOOKING = {
  ring: 'Looking for your hand…',
  bangle: 'Looking for your wrist…',
  earring: 'Looking for your face…',
  necklace: 'Looking for your shoulders…',
};

const ICONS = {
  hand: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M17 26V11a2.5 2.5 0 0 1 5 0v12M22 22V8a2.5 2.5 0 0 1 5 0v14M27 22V10a2.5 2.5 0 0 1 5 0v14M32 24v-8a2.5 2.5 0 0 1 5 0v13c0 8-5 14-13 14-5 0-8-2-11-6l-5-8a2.6 2.6 0 0 1 4.3-2.9L17 30"/></svg>',
  face: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M24 5c-8 0-13 6-13 15 0 10 6 19 13 19s13-9 13-19c0-9-5-15-13-15Z"/><path d="M11 21c-2 0-3 2-2.5 4s2 3.5 3.5 3.5M37 21c2 0 3 2 2.5 4S38 28.5 36.5 28.5"/><circle cx="10.5" cy="33" r="1.6"/><circle cx="37.5" cy="33" r="1.6"/></svg>',
  body: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="24" cy="13" r="7"/><path d="M19 20v5M29 20v5M6 44c1-10 6-15 18-15s17 5 18 15"/><path d="M17 27c2 6 4 9 7 9s5-3 7-9"/></svg>',
};
const ICON_FOR = { ring: 'hand', bangle: 'hand', earring: 'face', necklace: 'body' };

function cameraErrorMessage(err) {
  if (!window.isSecureContext) return 'The camera only works on a secure (https) connection.';
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was blocked. Allow the camera for this site in your browser settings, or try on with a photo instead.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found on this device. You can still try on with a photo.';
    case 'NotReadableError':
      return 'Your camera is being used by another app. Close it and try again, or use a photo.';
    default:
      return 'We could not start the camera. You can try again or use a photo instead.';
  }
}

export class TryOnStudio {
  constructor(root, products, thumbs = {}) {
    this.root = root;
    this.products = products;
    const q = (s) => root.querySelector(s);
    this.el = {
      stage: q('[data-stage]'),
      video: q('[data-video]'),
      photo: q('[data-photo]'),
      canvas: q('[data-gl]'),
      hint: q('[data-hint]'),
      hintIcon: q('[data-hint-icon]'),
      hintText: q('[data-hint-text]'),
      loader: q('[data-loader]'),
      loaderText: q('[data-loader-text]'),
      error: q('[data-error]'),
      errorText: q('[data-error-text]'),
      name: q('[data-product-name]'),
      kind: q('[data-product-kind]'),
      dock: q('[data-dock]'),
      size: q('[data-size]'),
      file: q('[data-file]'),
      shot: q('[data-shot]'),
      shotImg: q('[data-shot-img]'),
      shotSave: q('[data-shot-save]'),
      shotShare: q('[data-shot-share]'),
      status: q('[data-status]'),
    };

    // Transparent where there is no picture (photo letterbox, camera starting).
    this.renderer = createRenderer(this.el.canvas);
    this.scene = new THREE.Scene();
    addStudioLights(this.scene, 'room');
    // Orthographic, so a landmark at pixel (x, y) and any depth lands on (x, y).
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 10000, 30000);
    this.camera.position.set(0, 0, 20000);
    this.map = new FrameMap();

    // The camera frame (or photo) is drawn in the same WebGL canvas as the
    // jewellery. Each video frame is copied once, the tracker runs on that
    // copy and the same copy is displayed, so the jewellery can never lag
    // behind or run ahead of the picture.
    this.frame = document.createElement('canvas');
    this.frameCtx = this.frame.getContext('2d', { alpha: false });
    this.bgMat = new THREE.MeshBasicMaterial({ toneMapped: false, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    this.bg = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.bgMat);
    this.bg.renderOrder = -100;
    this.bg.frustumCulled = false;
    this.bg.visible = false;
    this.scene.add(this.bg);
    this.exposure = 1;
    this.exposureTarget = 1;
    this.mode = 'camera';
    this.userScale = 1;
    this.isOpen = false;
    this.lastSeen = -1e9;
    this.openedAt = 0;
    this._loop = this._loop.bind(this);

    this._buildDock(thumbs);
    this._bind();
    if (import.meta.env.DEV) window.__studio = this;
  }

  /* ---------------------------------------------------------------- ui */

  _buildDock(thumbs) {
    this.el.dock.innerHTML = '';
    for (const p of this.products) {
      const b = document.createElement('button');
      b.className = 'dock-item';
      b.type = 'button';
      b.dataset.id = p.id;
      b.setAttribute('aria-label', `Try on ${p.name}`);
      b.innerHTML = `<span class="dock-item__img">${thumbs[p.id] ? `<img src="${thumbs[p.id]}" alt="">` : ''}</span><span class="dock-item__name">${p.name}</span>`;
      b.addEventListener('click', () => this.selectProduct(p.id));
      this.el.dock.appendChild(b);
    }
  }

  setThumbnails(thumbs) {
    this.el.dock.querySelectorAll('.dock-item').forEach((b) => {
      const src = thumbs[b.dataset.id];
      const holder = b.querySelector('.dock-item__img');
      if (src && !holder.firstChild) holder.innerHTML = `<img src="${src}" alt="">`;
    });
  }

  _bind() {
    this.root.addEventListener('click', (e) => {
      const action = e.target.closest('[data-action]')?.dataset.action;
      if (action === 'close') this.close();
      if (action === 'capture') this.capture();
      if (action === 'upload') this.el.file.click();
      if (action === 'retry') this.useCamera();
      const mode = e.target.closest('[data-mode]')?.dataset.mode;
      if (mode === 'camera') this.useCamera();
      if (mode === 'photo') this.el.file.click();
    });
    this.el.file.addEventListener('change', () => {
      const file = this.el.file.files?.[0];
      if (file) this.usePhoto(file);
      this.el.file.value = '';
    });
    this.el.size.addEventListener('input', () => {
      this.userScale = parseFloat(this.el.size.value);
      if (this.mode === 'photo') this.photoDirty = true;
    });
    this.root.querySelector('[data-shot-close]').addEventListener('click', () => this._closeShot());
    this.el.shotShare.addEventListener('click', () => this._share());
    document.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.key === 'Escape') {
        if (!this.el.shot.hidden) this._closeShot();
        else this.close();
      }
    });
    this._bindAdjust();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.isOpen && this.mode === 'camera') this._stopCamera();
      else if (!document.hidden && this.isOpen && this.mode === 'camera' && !this.stream) this.useCamera();
    });
  }

  /** Drag an earring to sit it on your own lobe; double-tap it to reset. */
  _bindAdjust() {
    const c = this.el.canvas;
    const at = (e) => {
      const r = c.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    let drag = null;
    c.addEventListener('pointerdown', (e) => {
      const a = this.anchor;
      if (!a?.adjustable || drag) return;
      const [x, y] = at(e);
      const side = a.hit(x, y);
      if (!side) return;
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      const now = performance.now();
      if (now - (this.lastTap || 0) < 320) {
        a.resetAdjust();
        this.photoDirty = this.mode === 'photo';
        this.lastTap = 0;
        return;
      }
      this.lastTap = now;
      drag = { id: e.pointerId, side, x, y };
      this.root.classList.add('is-adjusting');
    });
    c.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const [x, y] = at(e);
      this.anchor.nudge(drag.side, x - drag.x, y - drag.y);
      drag.x = x;
      drag.y = y;
      // A photo is only measured once: place the earrings again now.
      if (this.mode === 'photo' && this.lastResult) this.anchor.apply(this.lastResult, this.map, performance.now() / 1000);
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      this.anchor?.saveAdjust?.();
      this.root.classList.remove('is-adjusting');
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }

  _setModeButtons() {
    this.root.querySelectorAll('[data-mode]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.mode === this.mode));
    });
  }

  _loader(text) {
    if (text) {
      this.el.loaderText.textContent = text;
      this.el.loader.hidden = false;
    } else {
      this.el.loader.hidden = true;
    }
  }

  _error(text) {
    if (text) {
      this.el.errorText.textContent = text;
      this.el.error.hidden = false;
      this._loader(null);
    } else {
      this.el.error.hidden = true;
    }
  }

  _status(text) {
    this.el.status.textContent = text || '';
    this.el.status.classList.toggle('is-on', !!text);
  }

  /* ------------------------------------------------------------ lifecycle */

  async open(productId) {
    this.root.hidden = false;
    document.body.classList.add('is-locked');
    requestAnimationFrame(() => this.root.classList.add('is-open'));
    this.isOpen = true;
    this.openedAt = performance.now();
    startGravity();
    this.selectProduct(productId || this.spec?.id || this.products[0].id);
    if (this.mode === 'camera') this.useCamera();
    else this.photoDirty = true;
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this._loop);
    this.root.querySelector('[data-action="close"]').focus({ preventScroll: true });
  }

  close() {
    this.isOpen = false;
    cancelAnimationFrame(this.raf);
    this._stopCamera();
    stopGravity();
    this.root.classList.remove('is-open');
    document.body.classList.remove('is-locked');
    this._closeShot();
    setTimeout(() => {
      if (!this.isOpen) this.root.hidden = true;
    }, 250);
    this.onClose?.();
  }

  async selectProduct(id) {
    const spec = this.products.find((p) => p.id === id) || this.products[0];
    this.spec = spec;
    this.el.name.textContent = spec.name;
    this.el.kind.textContent = spec.kind;
    this.el.dock.querySelectorAll('.dock-item').forEach((b) => {
      const on = b.dataset.id === spec.id;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
      if (on) b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    });
    this.anchor?.dispose();
    this.anchor = createAnchor(this, spec);
    this.lastSeen = -1e9;
    this.misses = 0;
    this.hintSince = performance.now();
    this.el.hintIcon.innerHTML = ICONS[ICON_FOR[spec.tryOn]];
    this.el.hintText.textContent = HINTS[spec.tryOn];
    this.photoDirty = true;

    const kind = TRACKER_FOR[spec.tryOn];
    if (this.trackerKind === kind && this.tracker) return;
    this.trackerKind = kind;
    this.tracker = null;
    const token = (this.token = (this.token || 0) + 1);
    this._status('Loading try-on engine…');
    try {
      const tracker = await loadTracker(kind);
      if (token !== this.token) return;
      await tracker.setMode(this.mode === 'camera' ? 'VIDEO' : 'IMAGE');
      if (token !== this.token) return;
      this.tracker = tracker;
      this.hintSince = performance.now();
      this.photoDirty = true;
      this._status(null);
    } catch (err) {
      console.error(err);
      if (token === this.token) {
        this._status(null);
        this._error('The try-on engine could not load. Check your connection and try again.');
      }
    }
  }

  async useCamera() {
    this.mode = 'camera';
    this._setModeButtons();
    this._error(null);
    this.el.photo.hidden = true;
    this.el.video.hidden = false;
    this._clearBackground();
    this.anchor?.reset();
    if (this.tracker) await this.tracker.setMode('VIDEO');
    if (this.stream) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      this._error(cameraErrorMessage());
      return;
    }
    this._loader('Starting camera…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
      });
      if (!this.isOpen || this.mode !== 'camera') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      this.el.video.srcObject = stream;
      await this.el.video.play().catch(() => {});
      this._watchFrames();
      this._loader(null);
      this.hintSince = performance.now();
    } catch (err) {
      console.warn(err);
      this._error(cameraErrorMessage(err));
    }
  }

  async usePhoto(file) {
    this._stopCamera();
    this.mode = 'photo';
    this._setModeButtons();
    this._error(null);
    this._loader('Reading photo…');
    const img = this.el.photo;
    if (this.photoUrl) URL.revokeObjectURL(this.photoUrl);
    this.photoUrl = URL.createObjectURL(file);
    img.src = this.photoUrl;
    try {
      await img.decode();
    } catch {
      this._loader(null);
      this._error('That file could not be opened as an image.');
      return;
    }
    img.hidden = false;
    this.el.video.hidden = true;
    this._clearBackground();
    this._loader(null);
    this.anchor?.reset();
    if (this.tracker) await this.tracker.setMode('IMAGE');
    this.photoDirty = true;
    this.hintSince = performance.now();
  }

  _stopCamera() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    const v = this.el.video;
    if (this.vfc && v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(this.vfc);
    this.vfc = 0;
    v.srcObject = null;
    this.lastVideoTime = -1;
    this.frameReady = false;
  }

  /** Flags each new camera frame (requestVideoFrameCallback where supported). */
  _watchFrames() {
    const v = this.el.video;
    this.lastVfcAt = performance.now();
    if (!v.requestVideoFrameCallback || this.vfc) return;
    const cb = () => {
      this.frameReady = true;
      this.lastVfcAt = performance.now();
      this.vfc = this.stream ? v.requestVideoFrameCallback(cb) : 0;
    };
    this.vfc = v.requestVideoFrameCallback(cb);
  }

  _newVideoFrame(v) {
    // Some browsers stop frame callbacks for a covered <video>: fall back
    // to watching the playback clock.
    if (this.vfc && performance.now() - this.lastVfcAt < 300) {
      const fresh = this.frameReady;
      this.frameReady = false;
      return fresh;
    }
    if (v.currentTime === this.lastVideoTime) return false;
    this.lastVideoTime = v.currentTime;
    return true;
  }

  _grabFrame(v) {
    const w = v.videoWidth;
    const h = v.videoHeight;
    if (this.frame.width !== w || this.frame.height !== h) {
      this.frame.width = w;
      this.frame.height = h;
    }
    this.frameCtx.drawImage(v, 0, 0, w, h);
    return this.frame;
  }

  _clearBackground() {
    this.bgTex?.dispose();
    this.bgTex = null;
    this.bgMat.map = null;
    this.bgMat.needsUpdate = true;
    this.bg.visible = false;
  }

  /** Shows `source` (the frame copy or the photo) behind the jewellery. */
  _setBackground(source, w, h) {
    if (!this.bgTex || this.bgTex.image !== source || this.bgW !== w || this.bgH !== h) {
      this.bgTex?.dispose();
      const tex = new THREE.Texture(source);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      this.bgTex = tex;
      this.bgW = w;
      this.bgH = h;
      this.bgMat.map = tex;
      this.bgMat.needsUpdate = true;
    }
    this.bgTex.needsUpdate = true;
  }

  _placeBackground(src) {
    const m = this.map;
    this.bg.visible = !!this.bgTex;
    this.bg.position.set(m.ox + m.dw / 2 - m.W / 2, m.H / 2 - (m.oy + m.dh / 2), 0);
    this.bg.scale.set(src.mirror ? -m.dw : m.dw, m.dh, 1);
  }

  /**
   * Matches the jewellery's exposure to the room: polished metal in a dim
   * room should not glow as if under shop lights.
   */
  _estimateLight(source, now, force) {
    if (!force && now - (this.lightAt || 0) < 500) return;
    this.lightAt = now;
    if (!this.lightCtx) {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 12;
      this.lightCtx = c.getContext('2d');
    }
    try {
      this.lightCtx.drawImage(source, 0, 0, 16, 12);
      const d = this.lightCtx.getImageData(0, 0, 16, 12).data;
      let y = 0;
      for (let i = 0; i < d.length; i += 4) {
        y += 0.2126 * (d[i] / 255) ** 2.2 + 0.7152 * (d[i + 1] / 255) ** 2.2 + 0.0722 * (d[i + 2] / 255) ** 2.2;
      }
      y /= d.length / 4;
      this.exposureTarget = Math.min(1.2, Math.max(0.72, (y / 0.16) ** 0.3));
      if (force) this.exposure = this.exposureTarget;
    } catch {
      /* tainted or not ready */
    }
  }

  /* ----------------------------------------------------------------- loop */

  _source() {
    if (this.mode === 'camera') {
      const v = this.el.video;
      if (v.readyState < 2 || !v.videoWidth) return null;
      return { el: v, w: v.videoWidth, h: v.videoHeight, fit: 'cover', mirror: true };
    }
    const img = this.el.photo;
    if (!img.naturalWidth || img.hidden) return null;
    return { el: img, w: img.naturalWidth, h: img.naturalHeight, fit: 'contain', mirror: false };
  }

  _resize() {
    const w = this.el.stage.clientWidth;
    const h = this.el.stage.clientHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    if (w !== this._w || h !== this._h || pr !== this._pr) {
      this._w = w;
      this._h = h;
      this._pr = pr;
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(w, h, false);
      Object.assign(this.camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 });
      this.camera.updateProjectionMatrix();
      this.photoDirty = true;
    }
  }

  _loop() {
    if (!this.isOpen) return;
    this.raf = requestAnimationFrame(this._loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - (this.prev || now)) / 1000);
    this.prev = now;
    this._resize();

    const src = this._source();
    const anchor = this.anchor;
    if (src) {
      this.map.update(this._w, this._h, src.w, src.h, src.fit, src.mirror);
      let res = null;
      let pic = null; // the picture the tracker looked at
      try {
        if (this.mode === 'camera') {
          if (this._newVideoFrame(src.el)) {
            const frame = this._grabFrame(src.el);
            this._setBackground(frame, src.w, src.h);
            this._estimateLight(frame, now);
            if (anchor && this.tracker?.mode === 'VIDEO') res = this.tracker.detectVideo(frame, now);
            pic = { el: frame, w: frame.width, h: frame.height };
          }
        } else {
          if (this.bgTex?.image !== src.el) {
            this._setBackground(src.el, src.w, src.h);
            this._estimateLight(src.el, now, true);
          }
          if (anchor && this.tracker?.mode === 'IMAGE' && this.photoDirty) {
            this.photoDirty = false;
            anchor.reset();
            res = this.tracker.detectImage(src.el);
            pic = { el: src.el, w: src.w, h: src.h };
            this.photoFound = false;
          }
        }
      } catch (err) {
        console.error('[try-on] detection failed', err);
      }
      this._placeBackground(src);
      if (res) {
        this.lastResult = res;
        // Re-acquired after losing track: start smoothing/physics afresh so
        // nothing snaps or swings from the jump.
        if (this.mode === 'camera' && !this._tracking()) anchor.reset();
        const found = anchor.apply(res, this.map, now / 1000, pic);
        if (found) {
          this.lastSeen = now;
          this.misses = 0;
          if (this.mode === 'photo') this.photoFound = true;
        } else {
          this.misses = (this.misses || 0) + 1;
        }
      }
    }

    const visible = this.mode === 'photo' ? !!this.photoFound && !!src : this._tracking();
    updateGravity(this.mode === 'photo' ? 1 : dt, this.mode === 'camera');
    if (anchor) {
      anchor.setVisible(visible);
      anchor.tick(dt, now / 1000);
    }

    const ready = !!this.tracker && !!src && this.el.error.hidden;
    const showHint = ready && !visible && now - Math.max(this.lastSeen, this.hintSince || 0) > 1200;
    this.el.hint.hidden = !showHint;
    // Once, the first time earrings are on: say they can be moved.
    if (visible && anchor?.adjustable && !this.tipShown) {
      this.tipShown = true;
      this.tipUntil = now + 5000;
    }
    if (ready && !visible && !showHint && this.el.loader.hidden) this._status(LOOKING[this.spec.tryOn]);
    else if (ready) this._status(visible && anchor?.adjustable && now < (this.tipUntil || 0) ? 'Drag an earring to fine-tune where it sits' : null);

    if (!src) this.bg.visible = false;
    this.exposure += (this.exposureTarget - this.exposure) * (1 - Math.exp(-dt * 2.5));
    this.renderer.toneMappingExposure = this.exposure;
    this.renderer.render(this.scene, this.camera);
    if (this.captureRequested) {
      this.captureRequested = false;
      this._compose();
    }
  }

  /** Still tracking? Tolerates a couple of missed frames and slow devices. */
  _tracking() {
    return (this.misses || 0) < 3 && performance.now() - this.lastSeen < 1500;
  }

  /* -------------------------------------------------------------- capture */

  capture() {
    if (!this._source()) return;
    this.captureRequested = true;
    this.root.classList.add('is-flash');
    setTimeout(() => this.root.classList.remove('is-flash'), 350);
  }

  _compose() {
    const W = this.el.canvas.width;
    const H = this.el.canvas.height;
    const pr = W / this._w;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0e0c0b';
    ctx.fillRect(0, 0, W, H);
    // The picture and the jewellery are already one image. This must run in
    // the same task as render() (no preserveDrawingBuffer).
    ctx.drawImage(this.el.canvas, 0, 0, W, H);

    const pad = 22 * pr;
    ctx.font = `${Math.round(20 * pr)}px "Cormorant Garamond", Georgia, serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 8 * pr;
    ctx.fillText(`${BRAND.name} · ${this.spec.name}`, W - pad, H - pad);

    c.toBlob((blob) => {
      if (!blob) return;
      this.shotBlob = blob;
      if (this.shotUrl) URL.revokeObjectURL(this.shotUrl);
      this.shotUrl = URL.createObjectURL(blob);
      this.el.shotImg.src = this.shotUrl;
      this.el.shotSave.href = this.shotUrl;
      this.el.shotSave.download = `${BRAND.name}-${this.spec.id}.png`.toLowerCase();
      const file = new File([blob], this.el.shotSave.download, { type: 'image/png' });
      this.el.shotShare.hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
      this.el.shot.hidden = false;
    }, 'image/png');
  }

  async _share() {
    if (!this.shotBlob) return;
    const file = new File([this.shotBlob], this.el.shotSave.download, { type: 'image/png' });
    try {
      await navigator.share({ files: [file], title: `${this.spec.name} · ${BRAND.name}`, text: `Trying on the ${this.spec.name}` });
    } catch {
      /* cancelled */
    }
  }

  _closeShot() {
    this.el.shot.hidden = true;
  }
}
