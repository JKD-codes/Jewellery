import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getStudioEnvironment } from './env.js';
import { getShadowTexture } from './materials.js';
import { buildJewel } from './jewellery.js';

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
};

/** A self-contained scene showing one product, used by every viewer. */
export class ProductScene {
  constructor(spec, { metal, env = 'light', fov = 24 } = {}) {
    this.spec = spec;
    this.present = PRESENT[spec.model];
    this.scene = new THREE.Scene();
    addStudioLights(this.scene, env);

    this.jewel = buildJewel(spec, { metal, env });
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

/** Large interactive viewer (product modal) with its own renderer. */
export class Viewer {
  constructor(container) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    container.appendChild(this.canvas);
    this.renderer = createRenderer(this.canvas);
    this.timer = new THREE.Timer();
    this.ps = null;
    this.running = false;
    this._loop = this._loop.bind(this);
    this.ro = new ResizeObserver(() => this._resize());
    this.ro.observe(container);
  }

  show(spec, metal) {
    this.ps?.dispose();
    this.controls?.dispose();
    this.ps = new ProductScene(spec, { metal, fov: 26 });
    const ps = this.ps;
    this.controls = new OrbitControls(ps.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = ps.baseDistance * 0.45;
    this.controls.maxDistance = ps.baseDistance * 1.6;
    this.controls.autoRotate = !reduceMotion && !ps.present.axis;
    this.controls.autoRotateSpeed = 1.2;
    this.controls.addEventListener('start', () => {
      ps.speed = 0;
      this.controls.autoRotate = false;
    });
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

  _resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    if (this.ps) {
      this.ps.camera.aspect = w / h;
      this.ps.camera.updateProjectionMatrix();
    }
  }

  _loop(now) {
    if (!this.running) return;
    requestAnimationFrame(this._loop);
    this.timer.update(now);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const t = this.timer.getElapsed();
    if (!this.ps) return;
    this.ps.update(t, dt);
    this.controls.update(dt);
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
