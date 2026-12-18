import * as THREE from 'three';
import { getStudioEnvironment } from './env.js';
import { getShadowTexture } from './materials.js';
import { buildJewel } from './jewellery.js';
import { JhumkaSway } from '../tryon/filters.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createRenderer(canvas, { alpha = true, preserve = false } = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha,
    preserveDrawingBuffer: preserve,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x000000, 0);
  return renderer;
}

export function addStudioLights(scene, env = 'light') {
  scene.environment = getStudioEnvironment(env);
  const k = env === 'dark' ? 1 : 0.45;
  scene.add(new THREE.HemisphereLight(0xfff4e6, 0x2b2520, 0.55 * k));
  const key = new THREE.DirectionalLight(0xffffff, 1.1 * k);
  key.position.set(-3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xfff0dd, 0.6 * k);
  rim.position.set(4, 2, -3);
  scene.add(rim);
}

// How each model is presented in a product viewer.
const PRESENT = {
  solitaire: { tilt: 0.34, axis: 'y', speed: 0.45, shadow: true, zoom: 1 },
  halo: { tilt: 0.34, axis: 'y', speed: 0.45, shadow: true, zoom: 1 },
  studs: { tilt: 0.05, axis: null, speed: 0, shadow: false, zoom: 1 },
  jhumka: { tilt: 0.05, axis: null, speed: 0, shadow: false, zoom: 1.02 },
  pendant: { tilt: 0.08, axis: null, speed: 0, shadow: false, zoom: 1.0 },
  kada: { tilt: -1.0, axis: 'z', speed: 0.22, shadow: true, zoom: 1.05 },
  photo: { tilt: 0, axis: null, speed: 0, shadow: false, zoom: 1.0 },
  photoBand: { tilt: 0.18, axis: 'y', speed: 0.3, shadow: true, zoom: 1.05 },
};

/** Which preset a product uses (photographed bangles are round, the rest flat). */
const presetKey = (spec) => (spec.model === 'photo' ? (spec.tryOn === 'bangle' ? 'photoBand' : 'photo') : spec.model);

/** A self-contained scene showing one product, used by every viewer. */
export class ProductScene {
  constructor(spec, { metal, env = 'light', fov = 24, spread = false } = {}) {
    this.spec = spec;
    this.present = PRESENT[presetKey(spec)];
    this.scene = new THREE.Scene();
    addStudioLights(this.scene, env);

    this.jewel = buildJewel(spec, { metal, env, spread });
    this.tilt = new THREE.Group();
    this.spin = new THREE.Group();
    this.tilt.rotation.x = this.present.tilt;
    this.tilt.add(this.spin);
    this.spin.add(this.jewel.root);
    this.scene.add(this.tilt);

    // Frame the piece from its real bounds.
    const sphere = new THREE.Box3().setFromObject(this.jewel.root).getBoundingSphere(new THREE.Sphere());
    const r = sphere.radius;
    this.jewel.root.position.sub(sphere.center);
    this.radius = r;
    this.camera = new THREE.PerspectiveCamera(fov, 1, r * 0.2, r * 20);
    this.baseDistance = (r / Math.sin(THREE.MathUtils.degToRad(fov / 2))) * 1.18 * this.present.zoom;
    this.camera.position.set(0, 0, this.baseDistance);
    this.camera.lookAt(0, 0, 0);

    if (this.present.shadow) {
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(r * 2.6, r * 2.6),
        new THREE.MeshBasicMaterial({ map: getShadowTexture(), transparent: true, depthWrite: false, opacity: 0.55 }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = -r * 1.02;
      shadow.scale.set(1, 0.55, 1);
      this.scene.add(shadow);
      this.shadow = shadow;
    }

    this.speed = reduceMotion ? 0 : this.present.speed;
    this.speedBoost = 1;
    this.angle = Math.random() * Math.PI * 2;
    this.pointer = new THREE.Vector2();
    this.pointerSmoothed = new THREE.Vector2();
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    // Keep the whole piece in frame on tall/narrow viewports.
    const fit = aspect < 1 ? 1 / aspect : 1;
    this.camera.position.setLength(this.baseDistance * Math.min(fit, 1.8));
    this.camera.updateProjectionMatrix();
  }

  update(t, dt) {
    if (this.manual) {
      // Posed by its owner (the 360° viewer); only the piece's own motion runs.
      this.jewel.update(t, dt);
      return;
    }
    const p = this.present;
    this.angle += dt * this.speed * this.speedBoost;
    if (p.axis === 'y') this.spin.rotation.y = this.angle;
    if (p.axis === 'z') this.spin.rotation.z = this.angle;
    // Gentle parallax toward the pointer.
    this.pointerSmoothed.lerp(this.pointer, Math.min(1, dt * 4));
    this.tilt.rotation.x = p.tilt + this.pointerSmoothed.y * 0.18;
    this.tilt.rotation.y = this.pointerSmoothed.x * 0.3;
    if (!reduceMotion) this.jewel.update(t, dt);
  }

  setMetal(key) {
    this.jewel.setMetal(key);
  }

  /** 0 -> 1 entrance: a small scale-up with a quarter turn. */
  setAppear(k) {
    const e = 1 - Math.pow(1 - k, 3);
    this.spin.scale.setScalar(0.8 + 0.2 * e);
    this.spin.position.y = (1 - e) * -this.radius * 0.08;
    if (this.shadow) this.shadow.material.opacity = 0.55 * e;
  }

  dispose() {
    this.jewel.dispose();
    this.shadow?.geometry.dispose();
    this.shadow?.material.dispose();
  }
}

/**
 * One fixed full-window canvas that draws many small 3D views (hero, cards)
 * using scissor rectangles that follow DOM elements. Far cheaper than one
 * WebGL context per card.
 */
export class ViewManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = createRenderer(canvas);
    this.renderer.setScissorTest(true);
    this.views = [];
    this.timer = new THREE.Timer();
    this.paused = false;
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  add(element, productScene, { interactive = false } = {}) {
    const view = { element, ps: productScene };
    this.views.push(view);
    if (interactive) {
      element.addEventListener('pointermove', (e) => {
        const r = element.getBoundingClientRect();
        productScene.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1);
      });
      element.addEventListener('pointerleave', () => productScene.pointer.set(0, 0));
    }
    element.addEventListener('pointerenter', () => (productScene.speedBoost = 3.2));
    element.addEventListener('pointerleave', () => (productScene.speedBoost = 1));
    return view;
  }

  _resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    if (this._w !== w || this._h !== h || this._pr !== pr) {
      this._w = w;
      this._h = h;
      this._pr = pr;
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(w, h, false);
    }
  }

  _loop(now) {
    requestAnimationFrame(this._loop);
    this.timer.update(now);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    if (this.paused) return;
    const t = this.timer.getElapsed();
    this._resize();
    const r = this.renderer;
    r.setScissorTest(false);
    r.clear();
    r.setScissorTest(true);
    for (const v of this.views) {
      const rect = v.element.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > this._h || rect.right < 0 || rect.left > this._w) continue;
      if (rect.width < 2 || rect.height < 2) continue;
      if (v.element.closest('[hidden]') || v.element.offsetParent === null) continue;
      // Wait for the card's own fade-in, then grow the piece into place.
      if (v.element.closest('.reveal:not(.is-in)')) {
        v.shownAt = null;
        continue;
      }
      v.shownAt ??= t;
      v.ps.setAppear(Math.min(1, (t - v.shownAt) / 1.2));
      const left = rect.left;
      const bottom = this._h - rect.bottom;
      r.setViewport(left, bottom, rect.width, rect.height);
      r.setScissor(left, bottom, rect.width, rect.height);
      v.ps.setAspect(rect.width / rect.height);
      v.ps.update(t, dt);
      r.render(v.ps.scene, v.ps.camera);
    }
  }
}

/* ------------------------------------------------------------ 360° view */

// Where each piece starts in the 360° view: yaw turns the turntable, pitch
// raises the camera (radians).
const VIEW360 = {
  solitaire: { yaw: 0.5, pitch: 0.2 },
  halo: { yaw: 0.5, pitch: 0.2 },
  studs: { yaw: 0.3, pitch: 0.1 },
  jhumka: { yaw: 0.35, pitch: 0.06 },
  pendant: { yaw: 0.25, pitch: 0.06 },
  kada: { yaw: 0.7, pitch: 0.38 },
  photoBand: { yaw: 0.3, pitch: 0.2 },
};
const PRESETS360 = {
  front: { yaw: 0 },
  side: { yaw: Math.PI / 2 },
  back: { yaw: Math.PI },
  top: { pitch: 1.3 },
};
const TAU = Math.PI * 2;
const PITCH_MIN = -1.15;
const PITCH_MAX = 1.42;
const ZOOM_MIN = 0.45;
const ZOOM_MAX = 1.5;
const SPIN = TAU / 14; // one turn in 14 s
const IDLE = 2.6; // s after the last touch before the turntable resumes
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
/** The angle equal to `a` (mod a turn) that is nearest to `ref`. */
const nearest = (a, ref) => a + Math.round((ref - a) / TAU) * TAU;

/**
 * The product modal's 360° viewer: the piece stands on a turntable under
 * fixed studio lights (so its sparkle moves as it turns) and the camera
 * can rise above or dip below it. Drag (with momentum), the angle dial,
 * the preset views, the arrow keys, pinch and the wheel all drive it; the
 * turntable spins on its own whenever it is left alone.
 */
export class Viewer {
  constructor(container, ui = {}) {
    this.container = container;
    this.ui = ui;
    this.canvas = document.createElement('canvas');
    container.appendChild(this.canvas);
    this.renderer = createRenderer(this.canvas);
    this.timer = new THREE.Timer();
    this.ps = null;
    this.running = false;
    this.pointers = new Map();
    this.playing = !reduceMotion;
    this._loop = this._loop.bind(this);
    this.ro = new ResizeObserver(() => this._resize());
    this.ro.observe(container);
    this._bindInput();
    this._bindUi();
  }

  show(spec, metal) {
    this.ps?.dispose();
    this.ps = new ProductScene(spec, { metal, fov: 26, spread: true });
    const ps = this.ps;
    ps.manual = true;
    // Stand the piece upright on the turntable and stop its showcase idling.
    ps.jewel.animate = null;
    ps.tilt.rotation.set(0, 0, 0);
    ps.spin.rotation.set(0, 0, 0);
    // Jhumka bells swing on their hinges as the turntable moves them.
    this.sways = (ps.jewel.parts.pieces || []).map((parts) => new JhumkaSway(parts));
    this.home = VIEW360[presetKey(spec)] || { yaw: 0, pitch: 0.15 };
    this.yaw = this.home.yaw;
    this.pitch = this.home.pitch;
    this.zoom = 1;
    this.vYaw = 0;
    this.vPitch = 0;
    this.spinV = 0;
    this.goal = null;
    this.idle = IDLE; // start turning straight away
    this.pointers.clear();
    this._setPlaying(!reduceMotion);
    // A photographed piece is flat: no turntable, just a little tilt when dragged.
    this.flat = presetKey(spec) === 'photo';
    if (this.flat) this._setPlaying(false);
    for (const el of [this.ui.top, this.ui.bottom]) if (el) el.style.display = this.flat ? 'none' : '';
    this.container.setAttribute('aria-label', `360° view of the ${spec.name}. Drag, or use the arrow keys, to turn it.`);
    this._resize();
    if (!this.running) {
      this.running = true;
      this.timer.reset();
      requestAnimationFrame(this._loop);
    }
  }

  setMetal(key) {
    this.ps?.setMetal(key);
  }

  stop() {
    this.running = false;
  }

  /** Turn to a preset ('front' | 'side' | 'back' | 'top') or home. */
  view(name) {
    const p = name === 'home' ? this.home : PRESETS360[name];
    if (!p) return;
    const yaw = p.yaw ?? this.yaw;
    const pitch = p.pitch ?? (name === 'top' ? this.pitch : clamp(this.home.pitch, 0, 0.25));
    this.goal = { yaw: nearest(yaw, this.yaw), pitch, zoom: name === 'home' ? 1 : this.zoom };
    this.vYaw = this.vPitch = 0;
    this._touch();
  }

  _touch() {
    this.idle = 0;
    this.spinV = 0;
  }

  _setPlaying(on) {
    this.playing = on;
    const b = this.ui.play;
    if (b) {
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? 'Pause the turntable' : 'Turn the piece automatically');
    }
  }

  _bindUi() {
    const { play, angle, views } = this.ui;
    play?.addEventListener('click', () => {
      this._setPlaying(!this.playing);
      if (this.playing) this.idle = IDLE;
    });
    // While the dial is held, it drives the turntable rather than follows it.
    angle?.addEventListener('pointerdown', () => (this.scrubbing = true));
    for (const ev of ['pointerup', 'pointercancel', 'change', 'blur']) angle?.addEventListener(ev, () => (this.scrubbing = false));
    angle?.addEventListener('input', () => {
      this.yaw = nearest((parseFloat(angle.value) * Math.PI) / 180, this.yaw);
      this.goal = null;
      this.vYaw = 0;
      this._touch();
    });
    views?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v360-view]');
      if (b) this.view(b.dataset.v360View);
    });
  }

  _bindInput() {
    const c = this.canvas;
    const turnPerPx = () => (TAU * 0.85) / Math.max(320, this.container.clientWidth);
    const spread = () => {
      const [a, b] = [...this.pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y) || 1;
    };
    c.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp });
      this.vYaw = this.vPitch = 0;
      this.goal = null;
      if (this.pointers.size === 2) this.pinch = spread();
      this._touch();
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      const dt = Math.max(0.008, (e.timeStamp - p.t) / 1000);
      Object.assign(p, { x: e.clientX, y: e.clientY, t: e.timeStamp });
      if (this.pointers.size === 1) {
        const k = turnPerPx();
        this.yaw += dx * k;
        this.pitch = clamp(this.pitch + dy * k, PITCH_MIN, PITCH_MAX);
        // Momentum: a smoothed estimate of how fast the hand was moving.
        this.vYaw += ((dx * k) / dt - this.vYaw) * 0.5;
        this.vPitch += ((dy * k) / dt - this.vPitch) * 0.5;
      } else if (this.pointers.size === 2) {
        const d = spread();
        this.zoom = clamp((this.zoom * this.pinch) / d, ZOOM_MIN, ZOOM_MAX);
        this.pinch = d;
      }
      this._touch();
    });
    const up = (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      this.pointers.delete(e.pointerId);
      // Held still before letting go: no flick.
      if (e.timeStamp - p.t > 90 || this.pointers.size) this.vYaw = this.vPitch = 0;
      this._touch();
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom = clamp(this.zoom * Math.exp(e.deltaY * 0.0012), ZOOM_MIN, ZOOM_MAX);
        this._touch();
      },
      { passive: false },
    );
    c.addEventListener('dblclick', () => this.view('home'));
    this.container.addEventListener('keydown', (e) => {
      if (e.target !== this.container) return;
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (step) {
        e.preventDefault();
        this.goal = {
          yaw: (this.goal?.yaw ?? this.yaw) + step[0] * (Math.PI / 12),
          pitch: clamp((this.goal?.pitch ?? this.pitch) + step[1] * 0.18, PITCH_MIN, PITCH_MAX),
          zoom: this.zoom,
        };
        this._touch();
      } else if (e.key === '+' || e.key === '=' || e.key === '-') {
        this.zoom = clamp(this.zoom * (e.key === '-' ? 1.15 : 1 / 1.15), ZOOM_MIN, ZOOM_MAX);
        this._touch();
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        this.ui.play?.click();
      } else if (e.key === 'Home' || e.key === '0') {
        this.view('home');
      }
    });
  }

  _resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    // The free area between the badge and the controls, where the piece is framed.
    const box = this.container.getBoundingClientRect();
    // (The badge is a small corner label: the piece may pass behind it.)
    // (Hidden for a flat photo piece: then the whole stage is free.)
    const shown = !this.flat;
    const top = shown && this.ui.top ? Math.max(0, this.ui.top.getBoundingClientRect().bottom - box.top) * 0.4 : 0;
    const bottom = shown && this.ui.bottom ? Math.max(0, box.bottom - this.ui.bottom.getBoundingClientRect().top) : 0;
    this.frame = { w, h, top, bottom };
  }

  _step(dt) {
    this.idle += dt;
    if (this.goal) {
      // Glide to a preset.
      const k = 1 - Math.exp(-dt * 7);
      this.yaw += (this.goal.yaw - this.yaw) * k;
      this.pitch += (this.goal.pitch - this.pitch) * k;
      this.zoom += (this.goal.zoom - this.zoom) * k;
      if (Math.abs(this.goal.yaw - this.yaw) + Math.abs(this.goal.pitch - this.pitch) < 1e-3) this.goal = null;
    } else if (!this.pointers.size) {
      // Let go with momentum, slowing like a well-oiled turntable.
      this.yaw += this.vYaw * dt;
      this.pitch = clamp(this.pitch + this.vPitch * dt, PITCH_MIN, PITCH_MAX);
      const f = Math.exp(-dt * 3.2);
      this.vYaw *= f;
      this.vPitch *= f;
      if (this.playing && this.idle > IDLE) {
        this.spinV += (SPIN - this.spinV) * (1 - Math.exp(-dt * 1.4));
        this.yaw += this.spinV * dt;
      }
    }
  }

  _apply() {
    const ps = this.ps;
    if (this.flat) {
      this.yaw = clamp(this.yaw, -0.35, 0.35);
      this.pitch = clamp(this.pitch, -0.2, 0.25);
    }
    // A pair of earrings turns side by side, each on its own spot.
    const turn = ps.jewel.parts.turn;
    if (turn) for (const { obj, rest } of turn) obj.rotation.y = rest + this.yaw;
    else ps.tilt.rotation.set(0, this.yaw, 0);
    const { w = 1, h = 1, top = 0, bottom = 0 } = this.frame || {};
    const cam = ps.camera;
    cam.aspect = w / h;
    // Fit the piece into the free area (narrow and short stages pull back).
    const free = Math.max(h * 0.45, h - top - bottom);
    const fit = clamp(Math.max(h / free, h / w), 1, 2.2);
    const dist = ps.baseDistance * fit * this.zoom;
    cam.position.set(0, Math.sin(this.pitch) * dist, Math.cos(this.pitch) * dist);
    cam.lookAt(0, 0, 0);
    cam.near = ps.radius * 0.05;
    // ... and centre it there rather than behind the controls.
    const shift = Math.round((bottom - top) / 2);
    if (shift) cam.setViewOffset(w, h, 0, shift, w, h);
    else cam.clearViewOffset();
    cam.updateProjectionMatrix();

    const { angle, deg } = this.ui;
    const d = Math.round(((((this.yaw * 180) / Math.PI) % 360) + 360) % 360) % 360;
    if (angle && !this.scrubbing) angle.value = String(d);
    if (deg && this._deg !== d) {
      this._deg = d;
      deg.textContent = `${d}°`;
    }
    if (angle) angle.style.setProperty('--p', `${(d / 360) * 100}%`);
  }

  _loop(now) {
    if (!this.running) return;
    requestAnimationFrame(this._loop);
    this.timer.update(now);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const t = this.timer.getElapsed();
    if (!this.ps) return;
    this._step(dt);
    this._apply();
    this.ps.update(t, dt);
    for (const s of this.sways) s.step(dt);
    this.renderer.render(this.ps.scene, this.ps.camera);
  }
}

/** Render a still of each product (used for the try-on product dock). */
export function renderThumbnails(specs, size = 192) {
  const canvas = document.createElement('canvas');
  const renderer = createRenderer(canvas, { preserve: true });
  renderer.setPixelRatio(1);
  renderer.setSize(size, size, false);
  const out = {};
  for (const spec of specs) {
    const ps = new ProductScene(spec, { fov: 24 });
    ps.speed = 0;
    ps.angle = 0.6;
    ps.setAspect(1);
    ps.update(0.8, 0.016);
    renderer.clear();
    renderer.render(ps.scene, ps.camera);
    out[spec.id] = canvas.toDataURL('image/png');
    ps.dispose();
  }
  renderer.dispose();
  renderer.forceContextLoss();
  return out;
}
