import * as THREE from 'three';
import { buildJewel } from '../three/jewellery.js';
import { createOccluderMaterial, getShadowTexture } from '../three/materials.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FACE_TRIS, FACE_VERTS } from './face-mesh.js';
import { ForearmFinder } from './forearm.js';
import { GRAVITY, JhumkaSway, OneEuro, OneEuroVec, PivotSmoother, STEP, Swing } from './filters.js';
import { Glints } from './glints.js';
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
  /** Normalised picture coordinates (u right, v down) and a depth -> scene position. */
  uv(u, v, z, out = v3()) {
    const x = this.mirror ? 1 - u : u;
    return out.set(this.ox + x * this.dw - this.W / 2, this.H / 2 - (this.oy + v * this.dh), z);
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
const _m = new THREE.Matrix4();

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
    this.jewel = buildJewel(spec, { env: 'room', single: true });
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
    // A bangle sits on the forearm, which the hand tracker does not see.
    this.finder = this.sim ? new ForearmFinder() : null;
    this.bendFilter = new OneEuro(1.2, 0.6);
    this.shiftFilter = new OneEuroVec(2, 1.2, 0.3);
    this.lastY = v3();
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
    this.bend = 0;
    this.bendT = undefined;
    this.bendFilter.reset();
    this.shift = [0, 0];
    this.shiftFilter.reset();
    this.lastY.set(0, 0, 0);
    this.onLeft = undefined;
  }

  /**
   * How far the forearm turns away from the hand's line in the picture
   * (radians): the wrist may be bent. Also where the middle of the arm is
   * (this.shift). Held, and eased back, while the picture cannot tell.
   */
  _bend(lms, map, pic, ppm, t) {
    const pw = pic.w;
    const ph = pic.h;
    const r = this.finder.find(
      pic.el,
      pw,
      ph,
      [lms[0].x * pw, lms[0].y * ph],
      [lms[9].x * pw, lms[9].y * ph],
      (ppm * pw) / map.dw,
    );
    const dt = this.bendT === undefined ? 0 : Math.max(0, t - this.bendT);
    this.bendT = t;
    const fade = Math.exp(-1.5 * dt);
    const target = r ? r.angle : this.bend * fade;
    this.bend = this.bendFilter.filter(target, t);
    const sh = r ? r.shift.map((v) => clamp(v, -15, 15)) : this.shift.map((v) => v * fade);
    this.shift = this.shiftFilter.filter(sh, t);
    this.debug = { bend: Math.round((this.bend * 180) / Math.PI), seen: r ? +r.score.toFixed(2) : null };
    return this.bend;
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

  apply(res, map, t, pic) {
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
    if (this.sim && this.sign) {
      // A kada is round, so which side is the back of the hand does not
      // matter; only that the frame never flips, which would spin the
      // stand-in for the wrist. Stay on the side it was.
      this.sign = map.dir(n.x, n.y, n.z, _d).dot(this.lastY) < 0 ? -1 : 1;
    } else if (!this.sign) this.sign = sign;
    else if (sign !== this.sign) {
      // Flipping turns a ring half a turn, so it must persist first.
      if (++this.flips >= 4) {
        this.sign = sign;
        this.flips = 0;
        // Turn the smoothed direction over with it, or on its way across
        // it would pass through nothing and the ring would spin.
        for (let i = 3; i < 6; i++) this.axes.f[i].negate();
      }
    } else this.flips = 0;

    const along = _t.subVectors(W[this.cfg.to], W[this.cfg.from]).normalize();
    if (this.finder && pic) {
      // Lay the bangle along the forearm: turn the hand's line, in the
      // picture's plane, by the bend the picture shows.
      const b = this._bend(lms, map, pic, ppm, t);
      const co = Math.cos(b);
      const si = Math.sin(b);
      along.set(along.x * co - along.y * si, along.x * si + along.y * co, along.z).normalize();
    }
    const a = map.dir(along.x, along.y, along.z, _a);
    const d = map.dir(n.x * this.sign, n.y * this.sign, n.z * this.sign, _d);
    const f = this.axes.filter([a.x, a.y, a.z, d.x, d.y, d.z], t);
    // Ring / wrist frame: z along the finger or forearm, y out of the back of the hand.
    const zAxis = _b.set(f[0], f[1], f[2]).normalize();
    const yAxis = _c.set(f[3], f[4], f[5]);
    yAxis.addScaledVector(zAxis, -yAxis.dot(zAxis)).normalize();
    const xAxis = _p.crossVectors(yAxis, zAxis);
    this.lastY.copy(yAxis);
    this.holder.quaternion.setFromRotationMatrix(_m.makeBasis(xAxis, yAxis, zAxis));

    const c = _r.lerpVectors(S[this.cfg.from], S[this.cfg.to], this.cfg.at);
    if (this.finder && pic) {
      // Centred on the arm, not on the tracker's wrist point.
      c.x += (map.mirror ? -this.shift[0] : this.shift[0]) * ppm;
      c.y -= this.shift[1] * ppm;
    }
    const fc = this.pos.filter([c.x, c.y, c.z], t);
    this.holder.position.set(fc[0], fc[1], fc[2]);
    this.holder.scale.setScalar(ppm * this.studio.userScale);
    // A photographed pair of bangles: the wrist on the left of the screen
    // wears the left one. Switch only once it is well across the middle.
    const setSide = this.jewel.parts.setSide;
    if (setSide) {
      const lim = map.W * 0.08;
      if (this.onLeft === undefined || (this.onLeft && fc[0] > lim) || (!this.onLeft && fc[0] < -lim)) {
        this.onLeft = fc[0] < 0;
        setSide(this.onLeft);
      }
    }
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

/*
 * The face tracker fits MediaPipe's canonical face (centimetres, see
 * face-mesh.js) to the picture and reports the fit as a pose: a rotation
 * and a position seen through a camera with a 63° vertical field of view.
 * The ear lobes, and the stand-ins for the face, skull and neck that hide
 * an earring as the head turns, are laid out on that canonical face and
 * projected exactly as the tracker projects it. So every point lands where
 * that part of the head really is in the picture, in perspective, however
 * far the head turns.
 */
const FOCAL = 1 / (2 * Math.tan((63 * Math.PI) / 360)); // in picture heights
const EAR = {
  // Piercing, on the front of each lobe (x per side). Checked against
  // photos of real ears and pierced lobes from the front to three-quarters.
  lobe: [7.65, -2.45, -4.25],
  // A drop hangs from the bottom of the hole, pulled down by its weight; a
  // stud sits on the piercing in the middle of the lobe, a little higher
  // and further back.
  stud: [0, 0.4, -0.2],
  // Beyond the face mesh: the back of the head and the neck.
  skull: { centre: [0, 1.5, -4.2], radii: [7.0, 10.5, 9.8] },
  neck: { centre: [0, -13, -4.6], radius: 5.2, length: 19 },
};
const _P = v3();
const ADJUST_KEY = 'sitara.earAdjust';
const ADJUST_MAX = 1.6; // cm either way

function loadAdjust() {
  try {
    const a = JSON.parse(localStorage.getItem(ADJUST_KEY));
    if (a && [a.x, a.y, a.z].every(Number.isFinite)) return a;
  } catch {
    /* private mode, bad data */
  }
  return { x: 0, y: 0, z: 0 };
}

/** One depth-only mesh for the face, skull and neck, in canonical cm. */
function headOccluderGeometry() {
  const parts = [];
  const face = new THREE.BufferGeometry();
  face.setAttribute('position', new THREE.BufferAttribute(FACE_VERTS.slice(), 3));
  face.setIndex(new THREE.BufferAttribute(FACE_TRIS, 1));
  parts.push(face);
  const skull = new THREE.SphereGeometry(1, 28, 18);
  skull.scale(...EAR.skull.radii);
  skull.translate(...EAR.skull.centre);
  parts.push(skull);
  const neck = new THREE.CylinderGeometry(EAR.neck.radius, EAR.neck.radius, EAR.neck.length, 24, 1, true);
  neck.translate(...EAR.neck.centre);
  parts.push(neck);
  for (const g of parts) {
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
  }
  const geo = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  return geo;
}

export class FaceAnchor extends Anchor {
  constructor(studio, spec) {
    super(studio, spec);
    // The head hides the far earring as you turn, gradually, like a real one.
    const geo = headOccluderGeometry();
    this.canon = geo.attributes.position.array.slice();
    // Jaws differ more than anything else on the average face: draw its
    // lower half a little narrower, so an earring hanging beside a slim jaw
    // is never cut by it. (It still hides the far earring as the head turns.)
    for (let i = 0; i < FACE_VERTS.length; i += 3) {
      const t = clamp((0.5 - this.canon[i + 1]) / 3.5, 0, 1);
      this.canon[i] *= 1 - 0.07 * t * t * (3 - 2 * t);
    }
    this.occ = this.occluder(geo);
    this.occ.material.side = THREE.DoubleSide;
    this.occ.frustumCulled = false;
    this.group.add(this.occ);

    this.isStud = spec.model === 'studs';
    this.isPhoto = spec.model === 'photo';
    this.sides = [-1, 1].map((o) => {
      const jewel = buildJewel(spec, { single: true, env: 'room' });
      this.jewels.push(jewel);
      if (jewel.parts.post) jewel.parts.post.visible = false;
      const holder = new THREE.Group();
      const turn = new THREE.Group();
      turn.add(jewel.root);
      holder.add(turn);
      this.group.add(holder);
      const p = jewel.parts;
      return {
        o, // canonical side: -1 is the picture's left in an unmirrored photo
        jewel,
        holder,
        turn,
        shown: true,
        ppm: 1,
        sway: p.drop ? new JhumkaSway(p) : null,
        glints: p.glints ? new Glints(p.glints, o + 3) : null,
      };
    });

    this.axes = new OneEuroVec(6, 1.4, 0.8);
    this.pos = new OneEuroVec(2, 1.4, 0.015);
    this.depth = new OneEuro(0.8, 0.03);
    // Ears sit a little differently on every head: the wearer can drag the
    // earrings onto their own lobes, and that is remembered.
    this.adjustable = true;
    this.adjust = loadAdjust();
    this.R = new THREE.Matrix3();
    this.Rs = new THREE.Quaternion();
    this.T = v3();
    this.reset();
  }

  reset() {
    this.axes.reset();
    this.pos.reset();
    this.depth.reset();
    this.ppm = 0;
    for (const s of this.sides) {
      s.sway?.reset();
      s.shown = true;
    }
  }

  /** Canonical point (cm) -> scene position; returns its distance from the camera (cm). */
  _project(x, y, z, out) {
    const e = this.R.elements;
    const T = this.T;
    const px = e[0] * x + e[3] * y + e[6] * z + T.x;
    const py = e[1] * x + e[4] * y + e[7] * z + T.y;
    const pz = e[2] * x + e[5] * y + e[8] * z + T.z;
    const d = Math.max(1, -pz);
    this.map.uv(0.5 + (px / d) * FOCAL * this.ar, 0.5 - (py / d) * FOCAL, (pz - T.z) * this.k, out);
    return d;
  }

  apply(res, map, t) {
    const m = res.facialTransformationMatrixes?.[0]?.data;
    if (!res.faceLandmarks?.[0] || !m || m.length < 16) return false;
    const depth = -m[14];
    if (!(depth > 5) || !map.dw) return false;
    const ar = map.dh / map.dw; // picture height / width

    // Smooth the pose: its two axes, where its origin is in the picture
    // (in display pixels, the units jitter is seen in) and its distance.
    const f = this.axes.filter([m[0], m[1], m[2], m[4], m[5], m[6]], t);
    const c = this.pos.filter([(0.5 + (m[12] / depth) * FOCAL * ar) * map.dw, (0.5 - (m[13] / depth) * FOCAL) * map.dh], t);
    const D = this.depth.filter(depth, t);
    _x.set(f[0], f[1], f[2]).normalize();
    _y.set(f[3], f[4], f[5]);
    _y.addScaledVector(_x, -_y.dot(_x)).normalize();
    _z.crossVectors(_x, _y);
    this.R.set(_x.x, _y.x, _z.x, _x.y, _y.y, _z.y, _x.z, _y.z, _z.z);
    this.T.set(((c[0] / map.dw - 0.5) * D) / (FOCAL * ar), ((0.5 - c[1] / map.dh) * D) / FOCAL, -D);
    this.map = map;
    this.ar = ar;
    this.k = (FOCAL * map.dh) / D; // pixels per cm at the head
    this.ppm = this.k / 10;

    // The same rotation in scene axes (the selfie view is a mirror image).
    if (map.mirror) {
      _x.set(_x.x, -_x.y, -_x.z);
      _y.set(-_y.x, _y.y, _y.z);
      _z.set(-_z.x, _z.y, _z.z);
    }
    this.Rs.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));

    // Stand-ins for the head, posed in perspective.
    const src = this.canon;
    const pos = this.occ.geometry.attributes.position;
    const dst = pos.array;
    for (let i = 0; i < src.length; i += 3) {
      this._project(src[i], src[i + 1], src[i + 2], _P);
      dst[i] = _P.x;
      dst[i + 1] = _P.y;
      dst[i + 2] = _P.z;
    }
    pos.needsUpdate = true;

    const seat = this.isStud ? EAR.stud : [0, 0, 0];
    const lx = EAR.lobe[0] + seat[0] + this.adjust.x;
    const ly = EAR.lobe[1] + seat[1] + this.adjust.y;
    const lz = EAR.lobe[2] + seat[2] + this.adjust.z;
    const e = this.R.elements;
    for (const s of this.sides) {
      // Each earring hangs from its own lobe, at the scale of its own depth.
      const d = this._project(s.o * lx, ly, lz, s.holder.position);
      // A photographed pair: each ear wears the piece from its side of the
      // photo (a single photo: mirrored on one side).
      s.jewel.parts.setSide?.(s.holder.position.x < 0);
      s.ppm = (FOCAL * map.dh) / d / 10;
      const side = map.mirror ? -s.o : s.o;
      // Ear lobes face outward: turn the front of the earring with them.
      s.holder.quaternion.copy(this.Rs);
      // (A flat photo turns less, so it never shows its edge face-on.)
      s.turn.rotation.y = side * (this.isStud ? 0.55 : this.isPhoto ? 0.12 : 0.35);
      // Past ~55° the far ear is wholly behind the head: stop drawing it
      // (with hysteresis). Before that the stand-ins hide it gradually.
      const nz = (e[2] * s.o + e[8] * 0.3) / 1.044;
      if (s.shown && nz < -0.6) s.shown = false;
      else if (!s.shown && nz > -0.5) s.shown = true;
      s.holder.visible = s.shown;
      // Nothing on the head hides the earring on the ear you can see, but
      // the far one goes behind the cheek from about 10° of turn: draw the
      // near one before the head's stand-ins and the far one after them.
      const near = s.near ? nz > 0.04 : nz > 0.12;
      if (near !== s.near) {
        s.near = near;
        // (Meshes only: a group's order would also sort it before the picture.)
        s.jewel.root.traverse((m) => {
          if (!m.isGroup && !m.isSprite) m.renderOrder = near ? -2 : 1;
        });
        // (Glints draw after everything solid, so they need this instead.)
        s.glints?.setDepthTest(!near);
      }
    }
    this.debug = { yaw: +((Math.atan2(e[6], e[8]) * 180) / Math.PI).toFixed(1), depth: +D.toFixed(1), shown: this.sides.map((s) => s.shown) };
    return true;
  }

  /** The earring drawn nearest stage pixel (x, y), if one is within reach. */
  hit(x, y) {
    if (!this.ppm || !this.group.visible) return null;
    let best = null;
    let bestD = Infinity;
    for (const s of this.sides) {
      if (!s.shown) continue;
      // A drop hangs below its piercing: aim at its middle. A stud is on it.
      const sx = s.holder.position.x + this.map.W / 2;
      const sy = this.map.H / 2 - s.holder.position.y + (this.isStud ? 0 : 8) * s.ppm;
      const d = Math.hypot(x - sx, y - sy);
      if (d < Math.max(48, 22 * s.ppm) && d < bestD) {
        best = s;
        bestD = d;
      }
    }
    return best;
  }

  /** Move the piercings by a drag of (dx, dy) stage pixels on one earring. */
  nudge(side, dx, dy) {
    if (!this.k) return;
    // The drag, in the head's own axes (cm); depth along the view is unknown.
    _P.set(dx / this.k, -dy / this.k, 0);
    if (this.map.mirror) _P.x = -_P.x;
    const e = this.R.elements;
    const cx = e[0] * _P.x + e[1] * _P.y;
    const cy = e[3] * _P.x + e[4] * _P.y;
    const cz = e[6] * _P.x + e[7] * _P.y;
    const a = this.adjust;
    // Outward on this ear is outward on both.
    a.x = clamp(a.x + cx * side.o, -ADJUST_MAX, ADJUST_MAX);
    a.y = clamp(a.y + cy, -ADJUST_MAX, ADJUST_MAX);
    a.z = clamp(a.z + cz, -ADJUST_MAX, ADJUST_MAX);
  }

  saveAdjust() {
    try {
      localStorage.setItem(ADJUST_KEY, JSON.stringify(this.adjust));
    } catch {
      /* not saved: fine */
    }
  }

  resetAdjust() {
    this.adjust = { x: 0, y: 0, z: 0 };
    this.saveAdjust();
  }

  tick(dt, t) {
    if (!this.ppm) return;
    const us = this.studio.userScale;
    for (const s of this.sides) {
      s.holder.scale.setScalar(s.ppm * us);
      // The bell swings from the hinge's real motion, measured in mm.
      s.sway?.step(dt, 1 / s.ppm);
      if (s.shown) s.glints?.update(t, s.ppm * us);
    }
  }

  dispose() {
    for (const s of this.sides) s.glints?.dispose();
    super.dispose();
  }
}

/* -------------------------------------------------------------- necklace */

/*
 * In the torso's frame (mm): origin midway between the shoulder joints
 * (where the pose tracker puts its shoulder points), x across, y up the
 * body, z forward. The joints sit well below the base of the neck, by how
 * much varies from person to person, so the base of the neck is found from
 * the mouth instead: a fairly constant distance above it.
 */
const NECK = {
  shoulders: 345, // mm between the shoulder landmarks
  notch: 125, // mouth to the base of the front of the neck, head level
  notchMax: 75, // ... which is at most this far above the shoulder joints
  halfWidth: 55, // chain meets the neck this far either side
  sides: 35, // ... this far above the base of the neck
  drop: 62, // lowest point of the chain below the base of the neck (an 18 in chain)
  depth: [20, 75], // forward of the shoulder joints: at the neck's sides, on the chest
  neck: { radius: [50, 45], z: 10 }, // the neck, for hiding the chain behind it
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
    neck.scale.set(NECK.neck.radius[0], 170, NECK.neck.radius[1]);
    neck.position.set(0, 85, NECK.neck.z);
    this.body.add(neck);
    this.neck = neck;

    // A photographed necklace hangs as one flat piece from the base of the neck.
    this.isPhoto = spec.model === 'photo';
    this.photoSwing = new Swing({ length: 60, damping: 10, limit: 0.12 });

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
    if (pendant) pendant.add(shadow);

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
    this.photoSwing.reset();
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

    // The base of the front of the neck, and where the chain meets the neck.
    const base = clamp(st.mouthAbove / ppm - NECK.notch, 0, NECK.notchMax);
    const hTop = base + NECK.sides;
    this.neck.position.y = base - 15 + 85;
    if (this.isPhoto) {
      // Top centre of the photo where the chain meets the neck, in front of
      // the neck's stand-in, swaying a little toward real "down".
      const root = this.jewel.root;
      this.body.localToWorld(root.position.set(0, hTop, NECK.neck.z + NECK.neck.radius[1] + 6));
      _p.copy(root.position).divideScalar(ppm);
      const dn = this.photoSwing.step(dt, _p, rest, Zw);
      root.quaternion.setFromUnitVectors(rest, dn).multiply(this.bodyQ);
      root.scale.setScalar(ppm * us);
      return;
    }
    // Chain: the lowest point drifts toward real "down" (lean, sway).
    this.body.localToWorld(_p.set(0, hTop, 0)).divideScalar(ppm);
    const dc = this.chainSwing.step(dt, _p, rest, Zw);
    const Rx = NECK.halfWidth;
    const Ry = NECK.sides + NECK.drop * us;
    const [z0, z1] = NECK.depth;
    const shift = Ry * dc.dot(Xw) * 0.6;
    const body = this.body;
    this.jewel.setCurve(
      (a, out) => {
        const th = (a * Math.PI) / 2;
        const k = Math.cos(th);
        // Round the neck at the sides, then forward over the collarbones.
        return body.localToWorld(out.set(Rx * Math.sin(th) + shift * k * k, hTop - Ry * k, z0 + (z1 - z0) * k));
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
