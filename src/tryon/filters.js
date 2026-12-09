import * as THREE from 'three';
import { gravity } from './gravity.js';

/**
 * One Euro filter (Casiez et al. 2012): smooths jitter when still, but
 * follows quickly when moving. Ideal for landmark tracking.
 */
export class OneEuro {
  constructor(minCutoff = 1.0, beta = 0.0, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }
  reset() {
    this.x = null;
    this.dx = 0;
    this.t = null;
  }
  /** The value changed sign on purpose: follow it at once. */
  negate() {
    if (this.x !== null) this.x = -this.x;
    this.dx = -this.dx;
  }
  static alpha(dt, cutoff) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(value, t) {
    if (this.x === null || !Number.isFinite(this.x)) {
      this.x = value;
      this.dx = 0;
      this.t = t;
      return value;
    }
    const dt = Math.max(1e-3, t - this.t);
    this.t = t;
    const dx = (value - this.x) / dt;
    const ad = OneEuro.alpha(dt, this.dCutoff);
    this.dx = ad * dx + (1 - ad) * this.dx;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = OneEuro.alpha(dt, cutoff);
    this.x = a * value + (1 - a) * this.x;
    return this.x;
  }
}

/** Filters an array of numbers (e.g. a vector) component-wise. */
export class OneEuroVec {
  constructor(size, minCutoff, beta, dCutoff) {
    this.f = Array.from({ length: size }, () => new OneEuro(minCutoff, beta, dCutoff));
  }
  filter(values, t) {
    return values.map((v, i) => this.f[i].filter(v, t));
  }
  reset() {
    this.f.forEach((f) => f.reset());
  }
}

/* ------------------------------------------------------------------ physics
 *
 * Simulation space is millimetres in the try-on scene's axes (x right, y up,
 * z toward the viewer). Gravity points along `gravity` (gravity.js): down the
 * screen, or true down when a phone's tilt sensor says otherwise. Everything is
 * driven by where the body actually is each frame: the simulated piece has
 * real mass and inertia and simply reacts to its mount moving. Nothing
 * differentiates noisy tracking data, so a still body gives a still piece
 * and fast motion gives a natural swing.
 */

export const GRAVITY = 9810; // mm/s²
export const STEP = 1 / 240; // fixed physics step (s)
const MAX_STEPS = 24; // ≤ 0.1 s of catch-up per frame

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _perp = new THREE.Vector3();

/**
 * Smooths the mount's path before it drives the physics. Trackers report
 * 15-30 times a second with a little noise, so the raw mount jumps in tiny
 * steps; real heads and hands cannot shake at those rates, so a 7 Hz
 * second-order low-pass keeps every real movement and drops the steps.
 * Only the swing reacts to this copy; the piece stays on the real mount.
 */
export class PivotSmoother {
  constructor(hz = 7) {
    this.k = 1 - Math.exp(-2 * Math.PI * hz * STEP);
    this.a = new THREE.Vector3();
    this.b = new THREE.Vector3();
  }
  reset(p) {
    this.a.copy(p);
    this.b.copy(p);
  }
  /** One physics step toward `p`; returns the smoothed position. */
  step(p) {
    this.a.lerp(p, this.k);
    this.b.lerp(this.a, this.k);
    return this.b;
  }
}

/**
 * A spherical pendulum: a mass on a rod of `length` mm hanging from a
 * moving pivot, integrated with position-based Verlet at 240 Hz.
 *
 *  - `damping` (1/s): how quickly a swing dies away (hinge friction, air).
 *  - `limit` (rad): the widest the piece can swing away from its mount's
 *    rest direction (a hinge or a chest stops it), hit inelastically.
 *  - an optional plane normal keeps the swing in one plane.
 */
export class Swing {
  constructor({ length, damping = 2.5, limit = 1.0 }) {
    this.length = length;
    this.damping = damping;
    this.cosLimit = Math.cos(limit);
    this.sinLimit = Math.sin(limit);
    this.bob = new THREE.Vector3();
    this.prev = new THREE.Vector3();
    this.pivot = new THREE.Vector3();
    this.dir = new THREE.Vector3(0, -1, 0);
    this.smooth = new PivotSmoother();
    this.has = false;
    this.acc = 0;
  }

  reset() {
    this.has = false;
    this.acc = 0;
  }

  /** Swing angle (rad) between the piece and straight down. */
  get angle() {
    return Math.acos(Math.max(-1, Math.min(1, this.dir.dot(gravity))));
  }

  _start(pivot, rest, normal) {
    this.dir.copy(gravity);
    if (normal) this.dir.addScaledVector(normal, -this.dir.dot(normal));
    if (this.dir.lengthSq() < 1e-6) this.dir.copy(rest);
    this.dir.normalize();
    this._limit(rest);
    this.bob.copy(pivot).addScaledVector(this.dir, this.length);
    this.prev.copy(this.bob);
    this.pivot.copy(pivot);
    this.smooth.reset(pivot);
    this.acc = 0;
    this.has = true;
  }

  _limit(rest) {
    const c = this.dir.dot(rest);
    if (c >= this.cosLimit) return false;
    _perp.copy(this.dir).addScaledVector(rest, -c);
    if (_perp.lengthSq() < 1e-10) _perp.set(1, 0, 0).addScaledVector(rest, -rest.x);
    if (_perp.lengthSq() < 1e-10) _perp.set(0, 0, 1).addScaledVector(rest, -rest.z);
    _perp.normalize();
    this.dir.copy(rest).multiplyScalar(this.cosLimit).addScaledVector(_perp, this.sinLimit);
    return true;
  }

  /**
   * Advance by dt seconds. `pivot` (mm) is where the mount is now, `rest`
   * the unit direction the mount points "down", `normal` an optional
   * unit plane normal. Returns the unit direction from pivot to mass.
   */
  step(dt, pivot, rest, normal = null) {
    if (!Number.isFinite(pivot.x + pivot.y + pivot.z)) return this.dir;
    // First frame, or a jump the body cannot make (tracking re-acquired):
    // start hanging at rest instead of being flung.
    if (!this.has || pivot.distanceTo(this.pivot) > 120) {
      this._start(pivot, rest, normal);
      return this.dir;
    }
    this.acc += Math.min(Math.max(dt, 0), 0.1);
    let n = Math.floor(this.acc / STEP);
    if (n > MAX_STEPS) {
      n = MAX_STEPS;
      this.acc = 0;
    } else {
      this.acc -= n * STEP;
    }
    if (n === 0) return this.dir;
    const keep = 1 - this.damping * STEP;
    const drop = GRAVITY * STEP * STEP;
    for (let i = 1; i <= n; i++) {
      // The mount moves smoothly across the frame.
      const mount = this.smooth.step(_p.lerpVectors(this.pivot, pivot, i / n));
      _v.subVectors(this.bob, this.prev).multiplyScalar(keep);
      this.prev.copy(this.bob);
      this.bob.add(_v);
      this.bob.addScaledVector(gravity, drop);
      // Rigid rod, optional plane, swing limit.
      this.dir.subVectors(this.bob, mount);
      if (normal) this.dir.addScaledVector(normal, -this.dir.dot(normal));
      if (this.dir.lengthSq() < 1e-10) this.dir.copy(rest);
      this.dir.normalize();
      this._limit(rest);
      this.bob.copy(mount).addScaledVector(this.dir, this.length);
    }
    this.pivot.copy(pivot);
    if (!Number.isFinite(this.bob.x + this.bob.y + this.bob.z)) this._start(pivot, rest, normal);
    return this.dir;
  }
}

const DOWN = new THREE.Vector3(0, -1, 0);
const _wp = new THREE.Vector3();
const _wr = new THREE.Vector3();
const _wd = new THREE.Vector3();
const _wq = new THREE.Quaternion();
const _wqi = new THREE.Quaternion();

/**
 * The moving parts of one jhumka (see jhumkaPiece in jewellery.js): the
 * bell on its hinge, the pearl clapper inside it and the rim pearls on
 * their jump rings. Each is a pendulum driven by the real motion of the
 * part it hangs from, so whatever moves the earring (a head in the try-on,
 * a turntable in the 360° view) makes it swing.
 */
export class JhumkaSway {
  constructor(parts) {
    this.parts = parts;
    // Bell on its hinge (~19 mm equivalent pendulum, ~3.6 Hz), settling in
    // about a second like a real one hooked through a lobe.
    this.swing = new Swing({ length: 19, damping: 3.2, limit: 0.75 });
    // Pearl clapper inside the bell, stopped by the rim.
    this.clapper = parts.clapper ? new Swing({ length: 15.7, damping: 3, limit: 0.32 }) : null;
    // Tiny pearls on jump rings: quick, short jiggle.
    this.pearls = parts.hangPearls ? new Swing({ length: 2.1, damping: 14, limit: 0.5 }) : null;
  }

  reset() {
    this.swing.reset();
    this.clapper?.reset();
    this.pearls?.reset();
  }

  /** Advance by dt seconds. `mm`: millimetres per world unit. */
  step(dt, mm = 1) {
    const { drop: hinge, bell, clapper, hangPearls, pearlPivot } = this.parts;
    // Bell: hangs from its hinge, driven by the hinge's real motion.
    hinge.parent.getWorldQuaternion(_wq);
    const rest = _wr.copy(DOWN).applyQuaternion(_wq);
    hinge.getWorldPosition(_wp).multiplyScalar(mm);
    const dir = this.swing.step(dt, _wp, rest);
    hinge.quaternion.setFromUnitVectors(DOWN, _wd.copy(dir).applyQuaternion(_wqi.copy(_wq).invert()));

    // Pieces inside the bell react to the bell's own motion.
    bell.getWorldQuaternion(_wq);
    _wqi.copy(_wq).invert();
    rest.copy(DOWN).applyQuaternion(_wq);
    if (this.clapper) {
      clapper.getWorldPosition(_wp).multiplyScalar(mm);
      const dc = this.clapper.step(dt, _wp, rest);
      clapper.quaternion.setFromUnitVectors(DOWN, _wd.copy(dc).applyQuaternion(_wqi));
    }
    if (this.pearls) {
      bell.localToWorld(_wp.copy(pearlPivot)).multiplyScalar(mm);
      const dp = this.pearls.step(dt, _wp, rest);
      hangPearls(_wd.copy(dp).applyQuaternion(_wqi));
    }
  }
}
