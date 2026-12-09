import * as THREE from 'three';
import { buildJewel } from '../three/jewellery.js';
import { createOccluderMaterial, getShadowTexture } from '../three/materials.js';
import { GRAVITY, OneEuro, OneEuroVec, PivotSmoother, STEP, Swing } from './filters.js';
import { gravity } from './gravity.js';

/*
 * Anchors turn tracker landmarks into a pose for the jewellery.
 *
 * The try-on scene is measured in CSS pixels of the stage: x right, y up,
 * z toward the viewer, origin in the middle, seen through an orthographic
 * camera so every landmark lands exactly on its pixel. Landmark depth uses
 * the same pixel scale (MediaPipe gives z in units of image width).
 *
 * Models are in millimetres, so each anchor estimates a "pixels per
 * millimetre" scale from body parts of known real size, and sets the pose
 * of a body frame (head, hand, torso) in which the jewellery, its physics
 * and the invisible body stand-ins (occluders) are laid out in real mm.
 */

const v3 = () => new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Maps normalised landmark coordinates to stage pixels and scene space. */
export class FrameMap {
  update(stageW, stageH, srcW, srcH, fit, mirror) {
    this.W = stageW;
    this.H = stageH;
    this.mirror = mirror;
    const s = fit === 'cover' ? Math.max(stageW / srcW, stageH / srcH) : Math.min(stageW / srcW, stageH / srcH);
    this.dw = srcW * s;
    this.dh = srcH * s;
    this.ox = (stageW - this.dw) / 2;
    this.oy = (stageH - this.dh) / 2;
  }
  /** Landmark -> stage pixel [x, y] (y down). */
  point(lm) {
    const x = this.mirror ? 1 - lm.x : lm.x;
    return [this.ox + x * this.dw, this.oy + lm.y * this.dh];
  }
  /** Landmark -> scene position in px, including its relative depth. */
  point3(lm, out = v3()) {
    const x = this.mirror ? 1 - lm.x : lm.x;
    return out.set(this.ox + x * this.dw - this.W / 2, this.H / 2 - (this.oy + lm.y * this.dh), -(lm.z || 0) * this.dw);
  }
  toScene(p, z = 0, out = v3()) {
    return out.set(p[0] - this.W / 2, this.H / 2 - p[1], z);
  }
  /** Tracker "world" vector (x right, y down, z away) -> scene direction. */
  dir(x, y, z, out = v3()) {
    return out.set(this.mirror ? -x : x, -y, -z);
  }
}

// Scratch objects (anchors run one at a time, never re-entrantly).
const _a = v3();
const _b = v3();
const _c = v3();
const _d = v3();
const _n = v3();
const _t = v3();
const _x = v3();
const _y = v3();
const _z = v3();
const _p = v3();
const _r = v3();
const _q = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _m = new THREE.Matrix4();

/** Rotation whose x axis is `x` and whose y axis is `y` made perpendicular. */
function frameQuat(x, y, out) {
  _x.copy(x).normalize();
  _y.copy(y).addScaledVector(_x, -y.dot(_x)).normalize();
  _z.crossVectors(_x, _y);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

class Anchor {
  constructor(studio, spec) {
    this.studio = studio;
    this.spec = spec;
    this.group = new THREE.Group();
    this.group.visible = false;
    studio.scene.add(this.group);
    this.jewels = [];
    this.disposables = [];
  }
  /** Depth-only stand-in for a body part: hides jewellery behind it. */
  occluder(geo) {
    const mat = createOccluderMaterial();
    this.disposables.push(geo, mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = -1;
    return mesh;
  }
  setVisible(v) {
    this.group.visible = v;
  }
  reset() {}
  tick() {}
  dispose() {
    this.studio.scene.remove(this.group);
    this.jewels.forEach((j) => j.dispose());
    this.disposables.forEach((d) => d.dispose());
  }
}

/* ------------------------------------------------------- rings & bangles */

const HAND = {
  // Ring: 40% of the way from the knuckle to the middle joint, snug.
  ring: { from: 13, to: 14, at: 0.4, limb: [8.4, 7.6], span: [-8, 8] },
  // Kada: around the wrist, free to slide along the forearm and to hang
  // off-centre within the gap between bangle and wrist.
  bangle: { from: 9, to: 0, at: 1.0, limb: [26, 19], span: [-30, 80], slide: [4, 30], innerR: 31 },
};
const BONES = [
  [0, 5],
  [0, 17],
  [5, 17],
  [9, 13],
  [13, 17],
  [5, 9],
];
const FINGERS = [
  [5, 8],
  [9, 12],
  [13, 16],
  [17, 20],
];

/**
 * A loose bangle: a mass that gravity and inertia move around the wrist.
 * It is confined to the gap between the bangle's inner rim and the wrist
 * (narrower further up the forearm) and between the hand and the forearm,
 * with friction where it touches skin. Works in wrist space, in mm:
 * x across the wrist, y out of the back of the hand, z up the forearm.
 */
export class BangleSim {
  constructor({ slide, limb, innerR }) {
    [this.zMin, this.zMax] = slide;
    this.gapX = innerR - limb[0];
    this.gapY = innerR - limb[1];
    this.local = v3();
    this.b = v3();
    this.prev = v3();
    this.o = v3();
    this.q = new THREE.Quaternion();
    this.has = false;
    this.acc = 0;
    this._L = v3();
    this._PL = v3();
    this._o = v3();
    this._q = new THREE.Quaternion();
    this._qi = new THREE.Quaternion();
    this._v = v3();
    this._g = v3();
    this._nrm = v3();
    this.smooth = new PivotSmoother();
  }
  reset() {
    this.has = false;
  }
  _gap(z) {
    // The forearm gets thicker away from the wrist.
    return [Math.max(1, this.gapX - 0.1 * z), Math.max(1.5, this.gapY - 0.26 * z)];
  }
  _sub(o, q) {
    const { b, prev, _L: L, _PL: PL, _v: v } = this;
    const qi = this._qi.copy(q).invert();
    v.subVectors(b, prev).multiplyScalar(1 - 1.5 * STEP);
    prev.copy(b);
    b.add(v);
    b.addScaledVector(gravity, GRAVITY * STEP * STEP);

    L.subVectors(b, o).applyQuaternion(qi);
    PL.subVectors(prev, o).applyQuaternion(qi);
    // Stopped by the hand / by the forearm thickening.
    if (L.z < this.zMin || L.z > this.zMax) {
      L.z = clamp(L.z, this.zMin, this.zMax);
      PL.z = L.z;
    }
    const [gx, gy] = this._gap(L.z);
    const e = (L.x / gx) ** 2 + (L.y / gy) ** 2;
    if (e > 1) {
      const s = 1 / Math.sqrt(e);
      L.x *= s;
      L.y *= s;
      // Resting on the wrist: no velocity into it, friction along it.
      v.subVectors(L, PL);
      const nrm = this._nrm.set(L.x / (gx * gx), L.y / (gy * gy), 0).normalize();
      const vn = v.dot(nrm);
      if (vn > 0) v.addScaledVector(nrm, -vn);
      v.x *= 0.985;
      v.y *= 0.985;
      // Coulomb friction (metal on skin, μ ≈ 0.45) from the weight pressing
      // on the wrist: on a gently sloping arm the bangle stays put, on a
      // steep one it slides, and once sliding it slows against the skin.
      const g = this._g.copy(gravity).applyQuaternion(qi);
      const grip = 0.45 * Math.max(0, g.dot(nrm)) * GRAVITY * STEP * STEP;
      v.z = Math.abs(v.z) <= grip ? 0 : v.z - Math.sign(v.z) * grip;
      L.z = clamp(PL.z + v.z, this.zMin, this.zMax);
      PL.subVectors(L, v);
    }
    b.copy(L).applyQuaternion(q).add(o);
    prev.copy(PL).applyQuaternion(q).add(o);
    this.local.copy(L);
  }
  /** origin (mm) and rotation of the wrist frame now. Returns local offset (mm). */
  step(dt, origin, q) {
    if (!Number.isFinite(origin.x + origin.y + origin.z)) return this.local;
    if (!this.has || origin.distanceTo(this.o) > 150) {
      this.local.set(0, 0, (this.zMin + this.zMax) / 2);
      this.b.copy(this.local).applyQuaternion(q).add(origin);
      this.prev.copy(this.b);
      // Let it settle where gravity puts it before it is first seen.
      for (let i = 0; i < 180; i++) this._sub(origin, q);
      this.prev.copy(this.b);
      this.o.copy(origin);
      this.q.copy(q);
      this.smooth.reset(origin);
      this.acc = 0;
      this.has = true;
      return this.local;
    }
    this.acc += Math.min(Math.max(dt, 0), 0.1);
    const n = Math.min(24, Math.floor(this.acc / STEP));
    this.acc = n === 24 ? 0 : this.acc - n * STEP;
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      const o = this.smooth.step(this._o.lerpVectors(this.o, origin, k));
      this._q.slerpQuaternions(this.q, q, k);
      this._sub(o, this._q);
    }
    if (n) {
      this.o.copy(origin);
      this.q.copy(q);
    }
    if (!Number.isFinite(this.b.x + this.b.y + this.b.z)) this.has = false;
    return this.local;
  }
}

export class HandAnchor extends Anchor {
  constructor(studio, spec) {
    super(studio, spec);
    this.cfg = HAND[spec.tryOn];
    this.jewel = buildJewel(spec, { env: 'room' });
    this.jewels.push(this.jewel);
    this.holder = new THREE.Group();
    this.holder.add(this.jewel.root);
    this.group.add(this.holder);
    this.jewel.root.renderOrder = 1;

    // The finger / wrist, so the far side of the band disappears behind it.
    const [rx, ry] = this.cfg.limb;
    const [z0, z1] = this.cfg.span;
    const geo = new THREE.CylinderGeometry(1, 1, 1, 40, 1, false);
    geo.rotateX(Math.PI / 2);
    const occ = this.occluder(geo);
    occ.scale.set(rx, ry, z1 - z0);
    occ.position.z = (z0 + z1) / 2;
    this.holder.add(occ);

    this.pos = new OneEuroVec(3, 1.4, 0.015);
    this.scale = new OneEuro(0.8, 0.4);
    this.axes = new OneEuroVec(6, 1.5, 0.8);
    this.pts = Array.from({ length: 21 }, v3);
    this.wpts = Array.from({ length: 21 }, v3);
    this.sim = this.cfg.slide ? new BangleSim(this.cfg) : null;
    this.reset();
  }

  reset() {
    this.pos.reset();
    this.scale.reset();
    this.axes.reset();
    this.sim?.reset();
    this.sign = 0;
    this.flips = 0;
    this.ppm = 0;
    this.lastPt = null;
  }

  /**
   * Which detected hand to dress. The camera frame is cropped to fill the
   * screen (a lot, on a portrait phone), so a hand can be tracked where the
   * user cannot see it. Prefer hands on screen, then the one nearest where
   * the piece already is (or the middle). Returns -1 if none is on screen.
   */
  _pick(res, map) {
    const hands = res.landmarks || [];
    const { from, to, at } = this.cfg;
    const ref = this.lastPt || [map.W / 2, map.H / 2];
    let best = -1;
    let bestScore = Infinity;
    for (let i = 0; i < hands.length; i++) {
      const h = hands[i];
      if (!h || h.length < 21 || !res.worldLandmarks?.[i]) continue;
      const a = map.point(h[from]);
      const b = map.point(h[to]);
      const x = a[0] + (b[0] - a[0]) * at;
      const y = a[1] + (b[1] - a[1]) * at;
      if (x < 0 || x > map.W || y < 0 || y > map.H) continue;
      const score = Math.hypot(x - ref[0], y - ref[1]);
      if (score < bestScore) {
        bestScore = score;
        best = i;
        this._pt = [x, y];
      }
    }
    return best;
  }

  apply(res, map, t) {
    const hand = this._pick(res, map);
    if (hand < 0) return false;
    this.lastPt = this._pt;
    const lms = res.landmarks[hand];
    const wl = res.worldLandmarks[hand];
    const S = this.pts;
    const W = this.wpts;
    for (let i = 0; i < 21; i++) {
      map.point3(lms[i], S[i]);
      W[i].set(wl[i].x, wl[i].y, wl[i].z).multiplyScalar(1000);
    }

    // Pixels per millimetre: palm bones in the image (with depth, so a
    // tilted hand is not under-sized) against their metric length.
    let px = 0;
    let mm = 0;
    for (const [a, b] of BONES) {
      px += S[a].distanceTo(S[b]);
      mm += W[a].distanceTo(W[b]);
    }
    if (mm < 5 || px < 5) return false;
    const ppm = this.scale.filter(px / mm, t);

    // Back-of-hand direction. Fingers always curl toward the palm, so a
    // visible curl settles it; otherwise use the tracker's handedness.
    const n = _n.subVectors(W[5], W[0]).cross(_t.subVectors(W[17], W[0])).normalize();
    let curl = 0;
    for (const [m, tip] of FINGERS) curl += _t.subVectors(W[tip], W[m]).dot(n);
    curl /= FINGERS.length;
    const label = (res.handedness?.[hand]?.[0] ?? res.handednesses?.[hand]?.[0])?.categoryName;
    let sign = label === 'Right' ? -1 : label === 'Left' ? 1 : this.sign || 1;
    if (Math.abs(curl) > 12) sign = curl > 0 ? -1 : 1;
    // Flipping would spin the piece half a turn, so it must persist first.
    if (!this.sign) this.sign = sign;
    else if (sign !== this.sign) {
      if (++this.flips >= 4) {
        this.sign = sign;
        this.flips = 0;
      }
    } else this.flips = 0;

    const along = _t.subVectors(W[this.cfg.to], W[this.cfg.from]).normalize();
    const a = map.dir(along.x, along.y, along.z, _a);
    const d = map.dir(n.x * this.sign, n.y * this.sign, n.z * this.sign, _d);
    const f = this.axes.filter([a.x, a.y, a.z, d.x, d.y, d.z], t);
    // Ring / wrist frame: z along the finger or forearm, y out of the back of the hand.
    const zAxis = _b.set(f[0], f[1], f[2]).normalize();
    const yAxis = _c.set(f[3], f[4], f[5]);
    yAxis.addScaledVector(zAxis, -yAxis.dot(zAxis)).normalize();
    const xAxis = _p.crossVectors(yAxis, zAxis);
    this.holder.quaternion.setFromRotationMatrix(_m.makeBasis(xAxis, yAxis, zAxis));

    const c = _r.lerpVectors(S[this.cfg.from], S[this.cfg.to], this.cfg.at);
    const fc = this.pos.filter([c.x, c.y, c.z], t);
    this.holder.position.set(fc[0], fc[1], fc[2]);
    this.holder.scale.setScalar(ppm * this.studio.userScale);
    this.ppm = ppm;
    return true;
  }

  tick(dt) {
    if (!this.sim || !this.ppm) return;
    const us = this.studio.userScale;
    _p.copy(this.holder.position).divideScalar(this.ppm);
    const local = this.sim.step(dt, _p, this.holder.quaternion);
    this.jewel.root.position.copy(local).divideScalar(us);
  }
}

/* -------------------------------------------------------------- earrings */

const FACE = {
  width: 142, // mm between face-outline landmarks 234 and 454, near the ears
  lobe: [74, -24, -10], // piercing, from the middle of those two points (x per side)
  head: { centre: [0, 15, -12], radii: [62, 105, 92] }, // ellipsoid stand-in for the head
};
// Face-outline landmark pairs (one per side), top to jaw.
const OUTLINE = [
  [234, 454],
  [127, 356],
  [93, 323],
  [132, 361],
];

export class FaceAnchor extends Anchor {
  constructor(studio, spec) {
    super(studio, spec);
    this.head = new THREE.Group();
    this.group.add(this.head);
    // The head hides the far earring as you turn, gradually, like a real one.
    const occ = this.occluder(new THREE.SphereGeometry(1, 48, 32));
    occ.position.fromArray(FACE.head.centre);
    occ.scale.fromArray(FACE.head.radii);
    this.head.add(occ);

    this.isStud = spec.model === 'studs';
    this.sides = [-1, 1].map((o) => {
      const jewel = buildJewel(spec, { single: true, env: 'room' });
      this.jewels.push(jewel);
      if (jewel.parts.post) jewel.parts.post.visible = false;
      const holder = new THREE.Group();
      holder.position.set(o * FACE.lobe[0], FACE.lobe[1], FACE.lobe[2]);
      // Ear lobes face outward: turn the front of the earring with them.
      holder.rotation.y = o * (this.isStud ? 0.5 : 0.35);
      holder.add(jewel.root);
      this.head.add(holder);
      const p = jewel.parts;
      return {
        o,
        jewel,
        holder,
        shown: true,
        // Bell of a jhumka on its hinge (~19 mm equivalent pendulum, ~3.6 Hz),
        // settling in about a second like a real one hooked through a lobe.
        swing: p.drop ? new Swing({ length: 19, damping: 3.2, limit: 0.75 }) : null,
        // Pearl clapper inside the bell, stopped by the rim.
        clapper: p.clapper ? new Swing({ length: 15.7, damping: 3, limit: 0.32 }) : null,
        // Tiny pearls on jump rings: quick, short jiggle.
        pearls: p.hangPearls ? new Swing({ length: 2.1, damping: 14, limit: 0.5 }) : null,
      };
    });

    this.pos = new OneEuroVec(3, 1.4, 0.015);
    this.axes = new OneEuroVec(6, 1.4, 0.8);
    this.scale = new OneEuro(0.8, 0.4);
    this.reset();
  }

  reset() {
    this.pos.reset();
    this.axes.reset();
    this.scale.reset();
    this.ppm = 0;
    for (const s of this.sides) {
      s.swing?.reset();
      s.clapper?.reset();
      s.pearls?.reset();
      s.shown = true;
    }
  }

  apply(res, map, t) {
    const lm = res.faceLandmarks?.[0];
    if (!lm || lm.length < 455) return false;
    // In the mirrored selfie view the face's own right side is on screen right.
    const L = map.mirror ? 1 : 0;
    const R = 1 - L;
    const left = map.point3(lm[OUTLINE[0][L]], _a);
    const right = map.point3(lm[OUTLINE[0][R]], _b);
    // 3D width does not shrink when the head turns, unlike the 2D one.
    const width = left.distanceTo(right);
    if (width < 20) return false;
    const mid = _c.addVectors(left, right).multiplyScalar(0.5);

    const across = _x.set(0, 0, 0);
    for (const pair of OUTLINE) {
      across.add(map.point3(lm[pair[R]], _p)).sub(map.point3(lm[pair[L]], _r));
    }
    const up = _y.subVectors(map.point3(lm[10], _p), map.point3(lm[152], _r));
    const f = this.axes.filter([across.x, across.y, across.z, up.x, up.y, up.z].map((v, i) => v / (i < 3 ? 4 : 1) / width), t);
    frameQuat(_p.set(f[0], f[1], f[2]), _r.set(f[3], f[4], f[5]), this.head.quaternion);

    const ppm = this.scale.filter(width / FACE.width, t);
    const c = this.pos.filter([mid.x, mid.y, mid.z], t);
    this.head.position.set(c[0], c[1], c[2]);
    this.head.scale.setScalar(ppm);
    this.ppm = ppm;

    // Past ~45° the far ear is fully behind the head: stop drawing it
    // (with hysteresis). Before that the head occluder hides it gradually.
    const zx = _d.set(0, 0, 1).applyQuaternion(this.head.quaternion).x;
    for (const s of this.sides) {
      const away = s.o * zx;
      if (s.shown && away > 0.8) s.shown = false;
      else if (!s.shown && away < 0.7) s.shown = true;
      s.holder.visible = s.shown;
    }
    return true;
  }

  tick(dt) {
    if (!this.ppm) return;
    const us = this.studio.userScale;
    const mm = 1 / this.ppm;
    for (const s of this.sides) {
      s.holder.scale.setScalar(us);
      if (!s.swing) continue;
      const parts = s.jewel.parts;

      // Bell: hangs from its hinge, driven by the hinge's real motion.
      const hinge = parts.drop;
      hinge.parent.getWorldQuaternion(_qp);
      const rest = _r.copy(DOWN).applyQuaternion(_qp);
      hinge.getWorldPosition(_p).multiplyScalar(mm);
      const dir = s.swing.step(dt, _p, rest);
      hinge.quaternion.setFromUnitVectors(DOWN, _d.copy(dir).applyQuaternion(_qi.copy(_qp).invert()));

      // Pieces inside the bell react to the bell's own motion.
      parts.bell.getWorldQuaternion(_qp);
      _qi.copy(_qp).invert();
      rest.copy(DOWN).applyQuaternion(_qp);
      if (s.clapper) {
        parts.clapper.getWorldPosition(_p).multiplyScalar(mm);
        const dc = s.clapper.step(dt, _p, rest);
        parts.clapper.quaternion.setFromUnitVectors(DOWN, _d.copy(dc).applyQuaternion(_qi));
      }
      if (s.pearls) {
        parts.bell.localToWorld(_p.copy(parts.pearlPivot)).multiplyScalar(mm);
        const dp = s.pearls.step(dt, _p, rest);
        parts.hangPearls(_d.copy(dp).applyQuaternion(_qi));
      }
    }
  }
}

/* -------------------------------------------------------------- necklace */

const NECK = {
  shoulders: 345, // mm between the shoulder landmarks
  halfWidth: 58, // chain meets the neck this far either side (mm)
  top: 55, // ... this high above the shoulder joints (the base of the neck), at most
  drop: 64, // lowest point below the shoulder line (an ~18-20 in chain)
  bulge: 26, // chain rests forward on the collarbones/chest
};

export class PoseAnchor extends Anchor {
  constructor(studio, spec) {
    super(studio, spec);
    this.jewel = buildJewel(spec, { env: 'room' });
    this.jewels.push(this.jewel);
    this.jewel.animate = null;
    this.group.add(this.jewel.root);

    // Torso frame (mm) with the neck, so the chain passes behind it when you turn.
    this.body = new THREE.Group();
    this.group.add(this.body);
    const neck = this.occluder(new THREE.CylinderGeometry(1, 1, 1, 40, 1, false));
    neck.scale.set(47, 170, 40);
    neck.position.set(0, 8 + 85, -6);
    this.body.add(neck);

    // Soft contact shadow where the pendant lies on the skin.
    const pendant = this.jewel.parts.pendant;
    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: getShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.6,
      toneMapped: false,
    });
    this.disposables.push(shadowGeo, shadowMat);
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.scale.set(14, 19, 1);
    shadow.position.set(0.6, -9.6, -2.2);
    pendant.add(shadow);

    this.posF = new OneEuroVec(2, 1.2, 0.012);
    this.axisF = new OneEuroVec(3, 1.2, 0.6);
    this.sizeF = new OneEuroVec(2, 0.8, 0.02);
    // The bottom of the chain sways like a heavy, well-damped pendulum
    // from the neck (skin friction), the pendant like a short one.
    this.chainSwing = new Swing({ length: 90, damping: 12, limit: 0.15 });
    this.pendSwing = new Swing({ length: 11, damping: 9, limit: 0.35 });
    this.bodyQ = new THREE.Quaternion();
    this.reset();
  }

  reset() {
    this.posF.reset();
    this.axisF.reset();
    this.sizeF.reset();
    this.chainSwing.reset();
    this.pendSwing.reset();
    this.state = null;
  }

  apply(res, map, t) {
    const lm = res.landmarks?.[0];
    if (!lm) return false;
    const vis = (i) => lm[i].visibility ?? 1;
    if (vis(11) < 0.4 || vis(12) < 0.4) return false;
    const L = map.point(lm[11]);
    const R = map.point(lm[12]);
    let ux = R[0] - L[0];
    let uy = R[1] - L[1];
    const sw = Math.hypot(ux, uy);
    if (sw < 30) return false;
    ux /= sw;
    uy /= sw;
    if (ux < 0) {
      ux = -ux;
      uy = -uy;
    }
    const cx = (L[0] + R[0]) / 2;
    const cy = (L[1] + R[1]) / 2;
    // "Up" the torso is square to the shoulders (not toward the head, which can tilt on its own).
    let upx = uy;
    let upy = -ux;
    const mx = (map.point(lm[9])[0] + map.point(lm[10])[0]) / 2;
    const my = (map.point(lm[9])[1] + map.point(lm[10])[1]) / 2;
    if (upx * (mx - cx) + upy * (my - cy) < 0) {
      upx = -upx;
      upy = -upy;
    }
    const mouthAbove = Math.max(0, (mx - cx) * upx + (my - cy) * upy);

    // How far the torso is turned, from the 3D pose: one shoulder nearer.
    let sinYaw = 0;
    const wl = res.worldLandmarks?.[0];
    if (wl) {
      const s = map.dir(wl[12].x - wl[11].x, wl[12].y - wl[11].y, wl[12].z - wl[11].z, _a);
      if (s.x < 0) s.negate();
      if (s.lengthSq() > 1e-8) sinYaw = clamp(s.normalize().z, -0.6, 0.6);
    }
    const cosYaw = Math.sqrt(1 - sinYaw * sinYaw);
    const ppm = sw / cosYaw / NECK.shoulders;

    const c = this.posF.filter([cx, cy], t);
    const ax = this.axisF.filter([ux * cosYaw, -uy * cosYaw, sinYaw], t);
    const sz = this.sizeF.filter([ppm, mouthAbove], t);
    this.state = { c, ax, ppm: sz[0], mouthAbove: sz[1], map };
    return true;
  }

  tick(dt) {
    const st = this.state;
    if (!st) return;
    const us = this.studio.userScale;
    const { ppm } = st;

    const X = _x.fromArray(st.ax).normalize();
    const Up = _y.set(-X.y, X.x, 0).normalize();
    const Z = _z.crossVectors(X, Up);
    this.bodyQ.setFromRotationMatrix(_m.makeBasis(X, Up, Z));
    st.map.toScene(st.c, 0, this.body.position);
    this.body.quaternion.copy(this.bodyQ);
    this.body.scale.setScalar(ppm);
    this.body.updateMatrixWorld(true);
    const Xw = _a.copy(X);
    const Zw = _b.copy(Z);
    const rest = _c.copy(Up).negate();

    // Chain: the lowest point drifts toward real "down" (lean, sway).
    const hTop = Math.min(NECK.top, (0.36 * st.mouthAbove) / ppm);
    this.body.localToWorld(_p.set(0, hTop, 0)).divideScalar(ppm);
    const dc = this.chainSwing.step(dt, _p, rest, Zw);
    const Rx = NECK.halfWidth;
    const Ry = hTop + NECK.drop * us;
    const bulge = NECK.bulge * us;
    const shift = Ry * dc.dot(Xw) * 0.6;
    const body = this.body;
    this.jewel.setCurve(
      (a, out) => {
        const th = (a * Math.PI) / 2;
        const k = Math.cos(th);
        return body.localToWorld(out.set(Rx * Math.sin(th) + shift * k * k, hTop - Ry * k, bulge * k));
      },
      ppm * us,
      Zw,
    );

    // Pendant: hangs toward real "down" from the bottom of the chain.
    const pendant = this.jewel.parts.pendant;
    _p.copy(pendant.position).divideScalar(ppm);
    const dp = this.pendSwing.step(dt, _p, rest, Zw);
    pendant.quaternion.setFromUnitVectors(rest, dp).multiply(this.bodyQ);
  }
}

export function createAnchor(studio, spec) {
  if (spec.tryOn === 'earring') return new FaceAnchor(studio, spec);
  if (spec.tryOn === 'necklace') return new PoseAnchor(studio, spec);
  return new HandAnchor(studio, spec);
}
