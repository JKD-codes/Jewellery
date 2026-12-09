import * as THREE from 'three';
import { buildJewel } from '../three/jewellery.js';
import { createOccluderMaterial } from '../three/materials.js';
import { AccelTracker, OneEuro, OneEuroVec, Pendulum } from './filters.js';

/*
 * Anchors turn tracker landmarks into a pose for the jewellery.
 *
 * The try-on scene is measured in CSS pixels of the stage: x right, y up,
 * z toward the viewer, origin in the middle. Models are in millimetres, so
 * each anchor estimates a "pixels per millimetre" scale from body landmarks
 * of known real size.
 */

const v3 = () => new THREE.Vector3();
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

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
  point(lm) {
    const x = this.mirror ? 1 - lm.x : lm.x;
    return [this.ox + x * this.dw, this.oy + lm.y * this.dh];
  }
  toScene(p, z = 0, out = v3()) {
    return out.set(p[0] - this.W / 2, this.H / 2 - p[1], z);
  }
  /** Tracker "world" vector (x right, y down, z away) -> scene direction. */
  dir(x, y, z, out = v3()) {
    return out.set(this.mirror ? -x : x, -y, -z);
  }
}

/**
 * Detection runs at the camera's rate (often 15-30 fps, slower on old
 * phones) while we render at the display rate. Each tracked object eases
 * toward its latest detected pose every frame, so it glides instead of
 * stepping. The first pose after a reset snaps into place.
 */
class Follow {
  constructor(obj, rate = 24) {
    this.obj = obj;
    this.rate = rate;
    this.p = new THREE.Vector3();
    this.q = new THREE.Quaternion();
    this.s = 1;
    this.has = false;
  }
  set(p, q, s) {
    this.p.copy(p);
    if (q) this.q.copy(q);
    this.s = s;
    if (!this.has) {
      this.obj.position.copy(this.p);
      this.obj.quaternion.copy(this.q);
      this.obj.scale.setScalar(this.s);
      this.has = true;
    }
  }
  tick(dt) {
    if (!this.has) return;
    const k = 1 - Math.exp(-dt * this.rate);
    this.obj.position.lerp(this.p, k);
    this.obj.quaternion.slerp(this.q, k);
    const sc = this.obj.scale.x + (this.s - this.obj.scale.x) * k;
    this.obj.scale.setScalar(sc);
  }
  reset() {
    this.has = false;
  }
}

const _tmpQ = new THREE.Quaternion();
const _tmpE = new THREE.Euler();
const _tmpV = new THREE.Vector3();

class Anchor {
  constructor(studio, spec) {
    this.studio = studio;
    this.spec = spec;
    this.group = new THREE.Group();
    this.group.visible = false;
    studio.scene.add(this.group);
    this.jewels = [];
  }
  setVisible(v) {
    this.group.visible = v;
  }
  reset() {}
  tick() {}
  dispose() {
    this.studio.scene.remove(this.group);
    this.jewels.forEach((j) => j.dispose());
    this.occluderGeo?.dispose();
  }
}

/* ------------------------------------------------------- rings & bangles */

const HAND = {
  ring: { from: 13, to: 14, at: 0.4, occ: [8.4, 7.6, 16] },
  bangle: { from: 9, to: 0, at: 1.17, occ: [26, 19, 90] },
};

export class HandAnchor extends Anchor {
  constructor(studio, spec) {
    super(studio, spec);
    this.cfg = HAND[spec.tryOn];
    this.jewel = buildJewel(spec, { env: 'room' });
    this.jewels.push(this.jewel);
    this.holder = new THREE.Group();
    this.holder.add(this.jewel.root);
    this.group.add(this.holder);

    // Depth-only stand-in for the finger / wrist hides the far side of the band.
    const [rx, ry, len] = this.cfg.occ;
    this.occluderGeo = new THREE.CylinderGeometry(1, 1, 1, 32, 1, false);
    this.occluderGeo.rotateX(Math.PI / 2);
    const occ = new THREE.Mesh(this.occluderGeo, createOccluderMaterial());
    occ.scale.set(rx, ry, len);
    occ.renderOrder = -1;
    this.holder.add(occ);
    this.jewel.root.renderOrder = 1;

    this.pos = new OneEuroVec(2, 1.4, 0.015);
    this.scale = new OneEuro(0.6, 0.0);
    this.axes = new OneEuroVec(6, 1.6, 0.25);
    this.basis = new THREE.Matrix4();
    this.follow = new Follow(this.holder);
  }

  reset() {
    this.pos.reset();
    this.scale.reset();
    this.axes.reset();
    this.follow.reset();
  }

  tick(dt) {
    this.follow.tick(dt);
  }

  apply(res, map, t) {
    const lms = res.landmarks?.[0];
    const wl = res.worldLandmarks?.[0];
    if (!lms || !wl) return false;
    const P = (i) => map.point(lms[i]);
    const Wv = (i) => new THREE.Vector3(wl[i].x, wl[i].y, wl[i].z);

    // Pixels per millimetre from several palm bones (image vs metric length).
    let px = 0;
    let mm = 0;
    for (const [a, b] of [
      [0, 5],
      [0, 17],
      [5, 17],
      [9, 13],
      [13, 17],
      [5, 9],
    ]) {
      px += dist(P(a), P(b));
      mm += Math.hypot(wl[a].x - wl[b].x, wl[a].y - wl[b].y) * 1000;
    }
    if (mm < 5) return false;
    const pxPerMm = this.scale.filter(px / mm, t);

    // Finger / forearm direction and the back-of-hand direction.
    const along = Wv(this.cfg.to).sub(Wv(this.cfg.from)).normalize();
    const palm = Wv(5).sub(Wv(0)).cross(Wv(17).sub(Wv(0))).normalize();
    const label = (res.handedness?.[0]?.[0] ?? res.handednesses?.[0]?.[0])?.categoryName;
    // For a right hand that cross product points out of the palm.
    const dorsal = label === 'Right' ? palm.negate() : palm;
    const a = map.dir(along.x, along.y, along.z);
    const d = map.dir(dorsal.x, dorsal.y, dorsal.z);
    const f = this.axes.filter([a.x, a.y, a.z, d.x, d.y, d.z], t);
    const zAxis = new THREE.Vector3(f[0], f[1], f[2]).normalize();
    const yAxis = new THREE.Vector3(f[3], f[4], f[5]);
    yAxis.addScaledVector(zAxis, -yAxis.dot(zAxis)).normalize();
    const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis);
    this.basis.makeBasis(xAxis, yAxis, zAxis);
    _tmpQ.setFromRotationMatrix(this.basis);

    const A = P(this.cfg.from);
    const B = P(this.cfg.to);
    const k = this.cfg.at;
    const c = this.pos.filter([A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k], t);
    this.follow.set(map.toScene(c, 0, _tmpV), _tmpQ, pxPerMm * this.studio.userScale);
    return true;
  }
}

/* -------------------------------------------------------------- earrings */

export class FaceAnchor extends Anchor {
  constructor(studio, spec) {
    super(studio, spec);
    this.sides = [0, 1].map((i) => {
      const jewel = buildJewel(spec, { single: true, env: 'room' });
      this.jewels.push(jewel);
      if (jewel.parts.post) jewel.parts.post.visible = false;
      const holder = new THREE.Group();
      const tilt = new THREE.Group();
      holder.add(tilt);
      tilt.add(jewel.root);
      this.group.add(holder);
      return {
        jewel,
        holder,
        tilt,
        out: i === 0 ? -1 : 1,
        pos: new OneEuroVec(2, 1.3, 0.02),
        accel: new AccelTracker(),
        pendulum: new Pendulum(0.055, 3.0),
        follow: new Follow(holder),
        shown: true,
      };
    });
    this.scale = new OneEuro(0.6, 0.0);
    this.roll = new OneEuro(1.2, 0.1);
    this.yaw = new OneEuro(1.2, 0.1);
    this.isStud = spec.model === 'studs';
  }

  reset() {
    this.scale.reset();
    this.roll.reset();
    this.yaw.reset();
    for (const s of this.sides) {
      s.pos.reset();
      s.accel.reset();
      s.pendulum.reset();
      s.follow.reset();
    }
  }

  apply(res, map, t) {
    const lm = res.faceLandmarks?.[0];
    if (!lm) return false;
    const P = (i) => map.point(lm[i]);
    const a = P(234);
    const b = P(454);
    const top = P(10);
    const chin = P(152);
    const nose = P(1);
    const faceW = dist(a, b);
    const faceH = dist(top, chin);
    if (faceW < 20) return false;
    const u = [(b[0] - a[0]) / faceW, (b[1] - a[1]) / faceW];
    let v = [-u[1], u[0]];
    if (v[0] * (chin[0] - top[0]) + v[1] * (chin[1] - top[1]) < 0) v = [-v[0], -v[1]];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const turn = ((nose[0] - mid[0]) * u[0] + (nose[1] - mid[1]) * u[1]) / (faceW / 2);

    const pxPerMm = this.scale.filter(faceW / 142, t);
    const roll = this.roll.filter(-Math.atan2(u[1], u[0]), t);
    const yaw = this.yaw.filter(Math.asin(Math.max(-0.95, Math.min(0.95, turn))) * Math.sign(u[0] || 1), t);
    this.pxPerMm = pxPerMm;

    const base = [a, b];
    for (const s of this.sides) {
      const o = s.out;
      const e = base[o < 0 ? 0 : 1];
      // Ear lobe: a little below and outside the face-outline point at ear level.
      const lobe = [
        e[0] + v[0] * 0.14 * faceH + o * u[0] * 0.024 * faceW,
        e[1] + v[1] * 0.14 * faceH + o * u[1] * 0.024 * faceW,
      ];
      const p = s.pos.filter(lobe, t);
      _tmpQ.setFromEuler(_tmpE.set(0, yaw * 0.85, roll));
      s.follow.set(map.toScene(p, 0, _tmpV), _tmpQ, pxPerMm * this.studio.userScale);
      // The ear on the side the face turns toward goes behind the head
      // (with hysteresis so it does not flicker at the threshold).
      const away = o < 0 ? -turn : turn;
      if (s.shown && away > 0.38) s.shown = false;
      else if (!s.shown && away < 0.3) s.shown = true;
      s.holder.visible = s.shown;
      if (this.isStud) s.tilt.rotation.y = o * 0.5;
      const acc = s.accel.push(p[0], p[1], t);
      s.pendulum.setPivotAcceleration(acc[0] / (pxPerMm * 1000));
      s.roll = roll;
    }
    return true;
  }

  tick(dt) {
    for (const s of this.sides) {
      s.follow.tick(dt);
      const th = s.pendulum.step(dt);
      const drop = s.jewel.parts.drop;
      if (drop) drop.rotation.z = -(s.roll || 0) + th;
    }
  }
}

/* -------------------------------------------------------------- necklace */

export class PoseAnchor extends Anchor {
  constructor(studio, spec) {
    super(studio, spec);
    this.jewel = buildJewel(spec, { env: 'room' });
    this.jewels.push(this.jewel);
    this.jewel.animate = null;
    this.group.add(this.jewel.root);
    this.f = new OneEuroVec(6, 1.0, 0.01);
    this.accel = new AccelTracker();
    this.pendulum = new Pendulum(0.07, 2.6);
  }

  apply(res, map, t) {
    const lm = res.landmarks?.[0];
    if (!lm) return false;
    const vis = (i) => lm[i].visibility ?? 1;
    if (vis(11) < 0.4 || vis(12) < 0.4) return false;
    const P = (i) => map.point(lm[i]);
    const L = P(11);
    const R = P(12);
    const mouth = [(P(9)[0] + P(10)[0]) / 2, (P(9)[1] + P(10)[1]) / 2];
    const raw = [(L[0] + R[0]) / 2, (L[1] + R[1]) / 2, L[0] - R[0], L[1] - R[1], mouth[0], mouth[1]];
    const [sx, sy, dx, dy, mx, my] = this.f.filter(raw, t);
    const sw = Math.hypot(dx, dy);
    if (sw < 30) return false;
    const u = [dx / sw, dy / sw];
    let up = [u[1], -u[0]];
    if (up[0] * (mx - sx) + up[1] * (my - sy) < 0) up = [-up[0], -up[1]];
    const mouthAbove = (mx - sx) * up[0] + (my - sy) * up[1];

    const pxPerMm = (sw / 345) * this.studio.userScale;
    const hTop = Math.min(30 * pxPerMm, 0.42 * mouthAbove);
    // [centre x, y, across x, y, up x, y, px/mm, top height]
    const target = [sx, sy, u[0], u[1], up[0], up[1], pxPerMm, hTop];
    if (!this.shown) this.shown = target.slice();
    this.target = target;
    this.map = map;
    const acc = this.accel.push(sx, sy, t);
    this.pendulum.setPivotAcceleration(acc[0] / (pxPerMm * 1000));
    return true;
  }

  reset() {
    this.f.reset();
    this.accel.reset();
    this.pendulum.reset();
    this.shown = null;
  }

  tick(dt) {
    if (!this.shown || !this.target) return;
    const k = 1 - Math.exp(-dt * 20);
    for (let i = 0; i < 8; i++) this.shown[i] += (this.target[i] - this.shown[i]) * k;
    const [sx, sy, ux, uy, upx, upy, pxPerMm, hTop] = this.shown;
    const Rx = 56 * pxPerMm;
    const Ry = hTop + 64 * pxPerMm;
    const bulge = 26 * pxPerMm;
    const tmp = [0, 0];
    const map = this.map;
    this.jewel.setCurve(
      (a, out) => {
        const th = (a * Math.PI) / 2;
        const lx = Rx * Math.sin(th);
        const ly = hTop - Ry * Math.cos(th);
        tmp[0] = sx + ux * lx + upx * ly;
        tmp[1] = sy + uy * lx + upy * ly;
        return map.toScene(tmp, bulge * Math.cos(th), out);
      },
      pxPerMm,
    );
    this.jewel.parts.pendant.rotation.z = this.pendulum.step(dt);
  }
}

export function createAnchor(studio, spec) {
  if (spec.tryOn === 'earring') return new FaceAnchor(studio, spec);
  if (spec.tryOn === 'necklace') return new PoseAnchor(studio, spec);
  return new HandAnchor(studio, spec);
}
