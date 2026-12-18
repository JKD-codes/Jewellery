import * as THREE from 'three';
import {
  bandGeometry,
  bandRadiusAt,
  brilliantGeometry,
  cabochonGeometry,
  clawGeometry,
  latheGeometry,
  outlines,
} from './geometry.js';
import { createMetal, createPearlMaterial, getGemMaterial, setMetal } from './materials.js';
import { buildPhoto } from './photo.js';

/*
 * Every piece is modelled procedurally at real size, in millimetres, so the
 * same model can sit in a product viewer or be scaled to a hand or face in
 * the try-on studio.
 *
 *  rings & bangles : finger/wrist runs along local Z, top of piece is +Y
 *  earrings        : origin at the piercing, hanging toward -Y, front is +Z
 *  necklace        : chain follows a curve (setCurve), pendant hangs at the
 *                    bottom of the curve
 */

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

// Shared geometries (built once).
const shared = {};
const sharedGeo = (key, make) => (shared[key] ??= make());
const roundGem = () => sharedGeo('round', () => brilliantGeometry());
const sphere = () => sharedGeo('sphere', () => new THREE.SphereGeometry(1, 24, 16));
const loSphere = () => sharedGeo('loSphere', () => new THREE.SphereGeometry(1, 10, 8));

class Jewel {
  constructor(spec) {
    this.spec = spec;
    this.root = new THREE.Group();
    this.metalMaterials = [];
    this.radius = 12;
    this.metal = spec.metal;
    this.ownGeometries = [];
    this.otherMaterials = []; // dispose callbacks for anything else a builder made
    this.parts = {};
    this.animate = null;
    this.env = spec.env || 'light';
  }
  gem(key, cut) {
    return getGemMaterial(key, this.env, cut);
  }
  metalMat() {
    const m = createMetal(this.metal);
    this.metalMaterials.push(m);
    return m;
  }
  pearlMat() {
    this._pearl ??= createPearlMaterial();
    return this._pearl;
  }
  mesh(geo, mat, parent = this.root, own = true) {
    const m = new THREE.Mesh(geo, mat);
    if (own) this.ownGeometries.push(geo);
    parent.add(m);
    return m;
  }
  instanced(geo, mat, matrices, parent = this.root, own = false) {
    const im = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    if (own) this.ownGeometries.push(geo);
    parent.add(im);
    return im;
  }
  setMetal(key) {
    this.metal = key;
    this.metalMaterials.forEach((m) => setMetal(m, key));
  }
  update(t, dt) {
    this.animate?.(t, dt);
  }
  dispose() {
    this.ownGeometries.forEach((g) => g.dispose());
    this.metalMaterials.forEach((m) => m.dispose());
    this._pearl?.dispose();
    this.otherMaterials.forEach((d) => d());
  }
}

const compose = (pos, quat, scale) => new THREE.Matrix4().compose(pos, quat, scale);
const uniform = (s) => new THREE.Vector3(s, s, s);

/** Evenly spaced points along a closed outline given as (x, y) pairs. */
function resampleClosed(points, spacing) {
  const lens = [0];
  for (let i = 1; i <= points.length; i++) {
    const a = points[i - 1];
    const b = points[i % points.length];
    lens.push(lens[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = lens[lens.length - 1];
  const count = Math.max(3, Math.round(total / spacing));
  const out = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const s = (k / count) * total;
    while (lens[seg + 1] < s) seg++;
    const a = points[seg];
    const b = points[(seg + 1) % points.length];
    const t = (s - lens[seg]) / (lens[seg + 1] - lens[seg] || 1);
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/** Offset a closed 2D outline outward by d (outline must be counter-clockwise). */
function offsetClosed(points, d) {
  return points.map((p, i) => {
    const a = points[(i - 1 + points.length) % points.length];
    const b = points[(i + 1) % points.length];
    const tx = b[0] - a[0];
    const ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    return [p[0] + (ty / l) * d, p[1] - (tx / l) * d];
  });
}

function closedTube(points2d, toVec3, radius, segments = 160) {
  const curve = new THREE.CatmullRomCurve3(points2d.map(toVec3), true);
  return new THREE.TubeGeometry(curve, segments, radius, 10, true);
}

/* ================================================================ rings === */

function buildSolitaire(j) {
  const metal = j.metalMat();
  const band = { innerR: 8.6, thickness: 1.75, width: 2.1, exponent: 2.6 };
  j.mesh(bandGeometry(band), metal);
  const ro = band.innerR + band.thickness;
  const R = 3.2; // ~1.00 ct
  const gy = ro + 0.55 + 0.86 * R;

  const gem = j.mesh(roundGem(), j.gem('diamond'), j.root, false);
  gem.scale.setScalar(R);
  gem.position.y = gy;

  // Six-claw cathedral head.
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const pts = [
      [0.28 * R * c, ro - 0.45, 0.28 * R * s],
      [0.62 * R * c, gy - 0.62 * R, 0.62 * R * s],
      [1.05 * R * c, gy - 0.05, 1.05 * R * s],
      [0.9 * R * c, gy + 0.2 * R, 0.9 * R * s],
    ];
    j.mesh(clawGeometry(pts, 0.11 * R), metal);
  }
  const rail = (r, tube, y) => {
    const g = new THREE.TorusGeometry(r, tube, 10, 64);
    g.rotateX(Math.PI / 2);
    g.translate(0, y, 0);
    j.mesh(g, metal);
  };
  rail(0.9 * R, 0.065 * R, gy - 0.3 * R);
  rail(0.5 * R, 0.06 * R, gy - 0.66 * R);

  j.radius = ro + 2;
  j.centerY = 2.5;
}

function buildHalo(j) {
  const metal = j.metalMat();
  const band = { innerR: 8.6, thickness: 1.6, width: 1.9, exponent: 2.6 };
  j.mesh(bandGeometry(band), metal);
  const ro = band.innerR + band.thickness;
  const R = 2.45;
  const ratio = 1.36;
  const oval = outlines.oval(ratio);
  const gy = ro + 1.15 + 0.86 * R;

  const centre = j.mesh(brilliantGeometry({ outline: oval, girdleSubdiv: 3 }), j.gem('emerald'));
  centre.scale.setScalar(R);
  centre.position.y = gy;

  // Outline of the centre stone in the XZ plane, counter-clockwise in (x, z).
  const outline = [];
  for (let k = 0; k < 160; k++) {
    const a = (k / 160) * Math.PI * 2;
    const r = oval(a) * R;
    outline.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  // (x, z) pairs run counter-clockwise, so a positive offset grows outward.
  const haloR = 0.5;
  const haloPath = offsetClosed(outline, 0.42 + haloR);
  const stones = resampleClosed(haloPath, haloR * 2.12);
  const hy = gy - 0.12;
  j.instanced(
    roundGem(),
    j.gem('diamond'),
    stones.map(([x, z]) => compose(_p.set(x, hy, z), _q.identity(), uniform(haloR))),
  );
  // Tiny beads between halo stones.
  j.instanced(
    loSphere(),
    metal,
    stones.map(([x, z], i) => {
      const [x2, z2] = stones[(i + 1) % stones.length];
      return compose(_p.set((x + x2) / 2, hy + 0.12, (z + z2) / 2), _q.identity(), uniform(0.14));
    }),
  );
  const to3 = (y) => ([x, z]) => new THREE.Vector3(x, y, z);
  j.mesh(closedTube(haloPath, to3(hy - 0.42), 0.42), metal);
  j.mesh(closedTube(offsetClosed(outline, 0.18), to3(gy - 0.05), 0.16), metal);

  // Four claws on the centre stone.
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const r = oval(a) * R;
    const c = Math.cos(a);
    const s = Math.sin(a);
    j.mesh(
      clawGeometry(
        [
          [0.3 * r * c, gy - 0.9 * R, 0.3 * r * s],
          [1.02 * r * c, gy - 0.05, 1.02 * r * s],
          [0.9 * r * c, gy + 0.2 * R, 0.9 * r * s],
        ],
        0.12 * R,
      ),
      metal,
    );
  }
  // Head post joining the setting to the band.
  const post = new THREE.CylinderGeometry(1.25, 0.9, gy - ro - 0.2, 24);
  post.translate(0, (gy + ro - 0.6) / 2, 0);
  j.mesh(post, metal);

  j.radius = ro + 2.5;
  j.centerY = 3;
}

/* ============================================================= earrings === */

/*
 * Starlight: a 0.50 ct round brilliant in four claws, ringed by sixteen
 * diamonds, large and small in turn, so the halo makes an eight-pointed
 * star. About 9.6 mm across. The halo stones lean outward a little, like
 * a cluster, so some of them always face the light.
 */
const STAR = {
  R: 2.6, // centre stone, ~0.50 ct
  big: { r: 0.72, at: 3.82, y: -0.6, tilt: 0.26 },
  small: { r: 0.42, at: 3.46, y: -0.66, tilt: 0.16 },
  count: 16,
};

/** Radius of a smooth eight-pointed star: `outer` at the points, `inner` between. */
const starRadius = (a, inner, outer) => inner + (outer - inner) * Math.pow(0.5 + 0.5 * Math.cos(8 * a), 1.6);

function studPiece(j, parent) {
  const metal = j.metalMaterials[0] ?? j.metalMat();
  const diamond = j.gem('diamond');
  const g = new THREE.Group();
  const { R, big, small } = STAR;
  const TAU = Math.PI * 2;
  j.mesh(roundGem(), diamond, g, false).scale.setScalar(R);
  // Where the stones' tables are, and which way they face: the try-on
  // studio makes them glint as the head moves.
  const glints = [{ p: new THREE.Vector3(0, 0.3 * R, 0), n: new THREE.Vector3(0, 1, 0), r: R }];

  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + Math.PI / 4;
    const c = Math.cos(a);
    const s = Math.sin(a);
    j.mesh(
      clawGeometry(
        [
          [0.22 * R * c, -1.05 * R, 0.22 * R * s],
          [0.78 * R * c, -0.55 * R, 0.78 * R * s],
          [1.05 * R * c, -0.04, 1.05 * R * s],
          [0.88 * R * c, 0.19 * R, 0.88 * R * s],
        ],
        0.1 * R,
      ),
      metal,
      g,
    );
  }
  const torus = (radius, tube, y) => {
    const t = new THREE.TorusGeometry(radius, tube, 10, 64);
    t.rotateX(Math.PI / 2);
    t.translate(0, y, 0);
    j.mesh(t, metal, g);
  };
  torus(0.82 * R, 0.07 * R, -0.34 * R); // basket rail
  torus(3.02, 0.15, -0.8); // seat between the centre and the halo

  // The halo.
  const axis = new THREE.Vector3();
  const stones = [];
  const beads = [];
  for (let k = 0; k < STAR.count; k++) {
    const s = k % 2 ? small : big;
    const a = (k / STAR.count) * TAU;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    // Lean the table outward: turn about the tangent, (0,1,0) toward (c,0,sn).
    _q.setFromAxisAngle(axis.set(sn, 0, -c), s.tilt);
    _p.set(c * s.at, s.y, sn * s.at);
    stones.push(compose(_p, _q, uniform(s.r)));
    const n = new THREE.Vector3(0, 1, 0).applyQuaternion(_q);
    glints.push({ p: _p.clone().addScaledVector(n, 0.3 * s.r), n, r: s.r });
    // A raised bead between each pair of stones holds both.
    const am = a + Math.PI / STAR.count;
    const rm = (big.at + small.at) / 2 + 0.12;
    beads.push(compose(_p.set(Math.cos(am) * rm, -0.36, Math.sin(am) * rm), _q.identity(), uniform(0.17)));
  }
  j.instanced(roundGem(), diamond, stones, g);
  j.instanced(loSphere(), metal, beads, g);

  // Star-shaped rim around the halo, and a smaller one behind it.
  const star = (inner, outer, n = 192) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU;
      const r = starRadius(a, inner, outer);
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
  const to3 = (y) => ([x, z]) => new THREE.Vector3(x, y, z);
  const rimIn = small.at + small.r + 0.12;
  const rimOut = big.at + big.r + 0.1;
  j.mesh(closedTube(star(rimIn, rimOut), to3(-0.72), 0.2, 256), metal, g);
  j.mesh(closedTube(star(2.95, 3.55), to3(-1.6), 0.3, 192), metal, g);
  // Eight struts from the back gallery out to the points of the star.
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU;
    const c = Math.cos(a);
    const s = Math.sin(a);
    j.mesh(
      clawGeometry(
        [
          [3.5 * c, -1.6, 3.5 * s],
          [4.15 * c, -1.25, 4.15 * s],
          [rimOut * c, -0.78, rimOut * s],
        ],
        0.17,
        12,
      ),
      metal,
      g,
    );
  }

  const post = new THREE.CylinderGeometry(0.42, 0.42, 9, 16);
  post.translate(0, -1.05 * R - 4.5, 0);
  const postMesh = j.mesh(post, metal, g);
  g.userData.post = postMesh;
  g.userData.glints = glints;
  g.rotation.x = Math.PI / 2; // gem faces the viewer, post goes back
  parent.add(g);
  return g;
}

function buildStuds(j, { single, spread }) {
  if (single) {
    const p = studPiece(j, j.root);
    j.parts.post = p.userData.post;
    j.parts.glints = { parent: p, points: p.userData.glints };
    j.radius = 5.5;
    return;
  }
  const a = studPiece(j, j.root);
  const b = studPiece(j, j.root);
  const pa = new THREE.Group();
  const pb = new THREE.Group();
  j.root.add(pa, pb);
  pa.add(a);
  pb.add(b);
  const gap = spread ? 9 : 6.2;
  pa.position.set(-gap, 0, 0);
  pb.position.set(gap, 0, 0);
  pa.rotation.y = 0.28;
  pb.rotation.y = -0.28;
  // Each turns on its own spot in the 360° view.
  j.parts.turn = [
    { obj: pa, rest: 0.28 },
    { obj: pb, rest: -0.28 },
  ];
  j.animate = (t) => {
    pa.rotation.y = 0.28 + Math.sin(t * 0.9) * 0.35;
    pb.rotation.y = -0.28 + Math.sin(t * 0.9 + 1.2) * 0.35;
  };
  j.radius = 11.5;
}

function jhumkaPiece(j) {
  const metal = j.metalMaterials[0] ?? j.metalMat();
  const ruby = j.gem('ruby', 'cabochon');
  const pearl = j.pearlMat();
  const piece = new THREE.Group();

  /* Floral top stud (faces +Z), centred on the piercing. */
  const flower = new THREE.Group();
  piece.add(flower);
  const plate = new THREE.CylinderGeometry(3.3, 3.3, 0.6, 40);
  plate.rotateX(Math.PI / 2);
  plate.translate(0, 0, -0.35);
  j.mesh(plate, metal, flower);
  const petals = [];
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    _q.setFromAxisAngle(Z, a);
    petals.push(compose(_p.set(Math.cos(a) * 2.45, Math.sin(a) * 2.45, 0.15), _q, _s.set(1.2, 0.72, 0.55)));
  }
  j.instanced(sphere(), metal, petals, flower);
  const dots = [];
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) / 8) * Math.PI * 2;
    dots.push(compose(_p.set(Math.cos(a) * 3.45, Math.sin(a) * 3.45, 0.05), _q.identity(), uniform(0.42)));
  }
  j.instanced(sphere(), metal, dots, flower);
  const cab = j.mesh(cabochonGeometry(0.7), ruby, flower);
  cab.scale.setScalar(1.45);
  cab.rotation.x = Math.PI / 2;
  cab.position.z = 0.35;
  const bezel = new THREE.TorusGeometry(1.5, 0.22, 10, 40);
  bezel.translate(0, 0, 0.35);
  j.mesh(bezel, metal, flower);

  /* Everything below the stud swings from a hinge just under the flower. */
  const hinge = new THREE.Group();
  hinge.position.y = -3.4;
  piece.add(hinge);
  const drop = new THREE.Group();
  drop.position.y = 3.4;
  hinge.add(drop);
  const link1 = new THREE.TorusGeometry(0.95, 0.28, 10, 28);
  link1.translate(0, -4.3, -0.1);
  j.mesh(link1, metal, drop);
  const link2 = new THREE.TorusGeometry(0.95, 0.28, 10, 28);
  link2.rotateY(Math.PI / 2);
  link2.translate(0, -5.75, -0.1);
  j.mesh(link2, metal, drop);

  /* Dome. */
  const bell = new THREE.Group();
  bell.position.z = -0.1;
  drop.add(bell);
  const top = -7.0;
  const Rr = 9.0;
  const Hd = 12.0;
  const rimY = top - Hd;
  const prof = (phi) => [0.9 + (Rr - 0.9) * Math.sin(phi), top - Hd * (1 - Math.cos(phi))];
  const pts = [];
  const K = 40;
  for (let k = 0; k <= K; k++) pts.push(new THREE.Vector2(...prof((k / K) * Math.PI * 0.5)));
  pts.push(new THREE.Vector2(Rr + 0.55, rimY - 0.7), new THREE.Vector2(Rr + 0.6, rimY - 1.25));
  pts.push(new THREE.Vector2(Rr - 0.4, rimY - 1.25));
  for (let k = K; k >= 0; k--) {
    const [r, y] = prof((k / K) * Math.PI * 0.5);
    pts.push(new THREE.Vector2(Math.max(0.35, r - 0.55), y - 0.5));
  }
  j.mesh(latheGeometry(pts, 96), metal, bell);
  const knob = j.mesh(sphere(), metal, bell, false);
  knob.scale.setScalar(1.25);
  knob.position.y = top + 0.15;

  const normalAt = (phi) => {
    const nr = Hd * Math.sin(phi);
    const ny = (Rr - 0.9) * Math.cos(phi);
    const l = Math.hypot(nr, ny);
    return [nr / l, ny / l];
  };
  // Granulation (bead) rows following the dome.
  const beads = [];
  for (const phi of [0.42, 1.0, 1.4]) {
    const [r, y] = prof(phi);
    const [nr, ny] = normalAt(phi);
    const rr = r + nr * 0.3;
    const count = Math.floor((Math.PI * 2 * rr) / 0.92);
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2;
      beads.push(compose(_p.set(Math.cos(a) * rr, y + ny * 0.3, Math.sin(a) * rr), _q.identity(), uniform(0.4)));
    }
  }
  j.instanced(sphere(), metal, beads, bell);

  // Ring of ruby cabochons in gold cups.
  const rubies = [];
  const cups = [];
  {
    const phi = 0.72;
    const [r, y] = prof(phi);
    const [nr, ny] = normalAt(phi);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 + 0.31;
      const n = new THREE.Vector3(Math.cos(a) * nr, ny, Math.sin(a) * nr).normalize();
      const p = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r).addScaledVector(n, 0.1);
      rubies.push(compose(p, new THREE.Quaternion().setFromUnitVectors(Y, n), uniform(0.82)));
      cups.push(compose(p, new THREE.Quaternion().setFromUnitVectors(Z, n), uniform(1)));
    }
  }
  j.instanced(cabochonGeometry(0.75, 20), ruby, rubies, bell, true);
  j.instanced(new THREE.TorusGeometry(0.88, 0.17, 8, 24), metal, cups, bell, true);

  // Rim and hanging pearls.
  const rim = new THREE.TorusGeometry(Rr + 0.45, 0.42, 10, 96);
  rim.rotateX(Math.PI / 2);
  rim.translate(0, rimY - 1.0, 0);
  j.mesh(rim, metal, bell);
  const pearls = [];
  const rings = [];
  const hooks = [];
  const N = 16;
  const PEARL_DROP = 1.7;
  const pearlSize = new THREE.Vector3(1.3, 1.4, 1.3);
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2;
    const rr = Rr + 0.45;
    const hook = new THREE.Vector3(Math.cos(a) * rr, rimY - 1.85, Math.sin(a) * rr);
    hooks.push(hook);
    pearls.push(compose(_p.set(hook.x, hook.y - PEARL_DROP, hook.z), _q.identity(), pearlSize));
    _q.setFromAxisAngle(Y, -a + Math.PI / 2);
    rings.push(compose(hook, _q, uniform(1)));
  }
  const pearlMesh = j.instanced(sphere(), pearl, pearls, bell);
  pearlMesh.frustumCulled = false;
  j.instanced(new THREE.TorusGeometry(0.52, 0.15, 8, 20), metal, rings, bell, true);
  const NEG_Y = new THREE.Vector3(0, -1, 0);
  const hangQ = new THREE.Quaternion();
  const hangP = new THREE.Vector3();
  const hangM = new THREE.Matrix4();
  /** Point every rim pearl along `dir` (unit, in bell space) from its jump ring. */
  const hangPearls = (dir) => {
    hangQ.setFromUnitVectors(NEG_Y, dir);
    for (let k = 0; k < N; k++) {
      hangP.copy(hooks[k]).addScaledVector(dir, PEARL_DROP);
      pearlMesh.setMatrixAt(k, hangM.compose(hangP, hangQ, pearlSize));
    }
    pearlMesh.instanceMatrix.needsUpdate = true;
  };

  // Central clapper: a drop pearl on a wire, free to swing inside the bell.
  const clap = new THREE.Group();
  clap.position.y = top - 0.5;
  bell.add(clap);
  const wire = new THREE.CylinderGeometry(0.18, 0.18, Hd - 1.5, 8);
  wire.translate(0, -(Hd - 1.5) / 2, 0);
  j.mesh(wire, metal, clap);
  const clapper = j.mesh(sphere(), pearl, clap, false);
  clapper.scale.set(2.2, 2.55, 2.2);
  clapper.position.y = rimY - 1.6 - clap.position.y;

  Object.assign(piece.userData, {
    drop: hinge,
    bell,
    clapper: clap,
    hangPearls,
    pearlPivot: new THREE.Vector3(0, rimY - 1.85, 0),
  });
  piece.scale.setScalar(1.2); // ~3.4 cm long
  return piece;
}

function buildJhumka(j, { single, spread }) {
  if (single) {
    const p = jhumkaPiece(j);
    j.root.add(p);
    const { drop, bell, clapper, hangPearls, pearlPivot } = p.userData;
    Object.assign(j.parts, { drop, bell, clapper, hangPearls, pearlPivot });
    j.radius = 19;
    return;
  }
  const a = jhumkaPiece(j);
  const b = jhumkaPiece(j);
  const gap = spread ? 16.5 : 13;
  a.position.x = -gap;
  b.position.x = gap;
  a.rotation.y = 0.35;
  b.rotation.y = -0.35;
  j.root.add(a, b);
  j.parts.pieces = [a.userData, b.userData];
  j.parts.turn = [
    { obj: a, rest: 0.35 },
    { obj: b, rest: -0.35 },
  ];
  const da = a.userData.drop;
  const db = b.userData.drop;
  j.animate = (t) => {
    da.rotation.z = Math.sin(t * 1.7) * 0.07;
    db.rotation.z = Math.sin(t * 1.7 + 0.9) * 0.07;
    da.rotation.x = Math.sin(t * 1.3) * 0.05;
    db.rotation.x = Math.sin(t * 1.3 + 0.5) * 0.05;
    a.rotation.y = 0.35 + Math.sin(t * 0.5) * 0.3;
    b.rotation.y = -0.35 + Math.sin(t * 0.5 + 0.8) * 0.3;
  };
  j.radius = 24;
  j.centerY = -12;
}

/* ============================================================= necklace === */

function pendantPiece(j) {
  const metal = j.metalMaterials[0] ?? j.metalMat();
  const g = new THREE.Group();

  const bail = new THREE.TorusGeometry(1.45, 0.42, 12, 32);
  bail.rotateY(Math.PI / 2);
  j.mesh(bail, metal, g);
  const knot = j.mesh(sphere(), metal, g, false);
  knot.scale.setScalar(0.6);
  knot.position.y = -2.05;

  const R = 3.0;
  const shape = outlines.pear;
  const gemMesh = j.mesh(brilliantGeometry({ outline: shape, girdleSubdiv: 3 }), j.gem('ruby'), g);
  // gem +Y (table) -> +Z, gem +X (point) -> +Y
  gemMesh.setRotationFromMatrix(
    new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)),
  );
  const tipLen = shape(0) * R;
  const cy = -2.6 - tipLen - 1.1;
  gemMesh.scale.setScalar(R);
  gemMesh.position.set(0, cy, 0.35);

  // Outline in the pendant plane: gem (x, z) -> pendant (z, x).
  const outline = [];
  for (let k = 0; k < 180; k++) {
    const a = (k / 180) * Math.PI * 2;
    const r = shape(a) * R;
    outline.push([Math.sin(a) * r, cy + Math.cos(a) * r]);
  }
  // That traversal is clockwise in (x, y): outward offset is negative.
  const to3 = (z) => ([x, y]) => new THREE.Vector3(x, y, z);
  j.mesh(closedTube(offsetClosed(outline, -0.12), to3(0.3), 0.3), metal, g);

  const haloR = 0.52;
  const haloPath = offsetClosed(outline, -(0.55 + haloR));
  const stones = resampleClosed(haloPath, haloR * 2.15);
  _q.setFromUnitVectors(Y, Z);
  j.instanced(
    roundGem(),
    j.gem('diamond'),
    stones.map(([x, y]) => compose(_p.set(x, y, 0.05), _q, uniform(haloR))),
    g,
  );
  j.mesh(closedTube(haloPath, to3(-0.4), 0.5), metal, g);
  j.mesh(closedTube(offsetClosed(outline, -(1.15 + haloR * 2)), to3(-0.1), 0.24), metal, g);

  // Solid backing plate.
  const back = offsetClosed(outline, -(1.2 + haloR * 2));
  const plateShape = new THREE.Shape(back.map(([x, y]) => new THREE.Vector2(x, y)));
  const plate = new THREE.ExtrudeGeometry(plateShape, { depth: 0.5, bevelEnabled: true, bevelSize: 0.2, bevelThickness: 0.2, bevelSegments: 2 });
  plate.translate(0, 0, -1.25);
  j.mesh(plate, metal, g);

  g.userData.height = -cy + shape(Math.PI) * R + 2;
  return g;
}

const MAX_LINKS = 320;

function buildPendant(j) {
  const metal = j.metalMat();
  const linkGeo = new THREE.TorusGeometry(0.82, 0.24, 8, 22);
  linkGeo.scale(1.5, 1, 1);
  j.ownGeometries.push(linkGeo);
  const chain = new THREE.InstancedMesh(linkGeo, metal, MAX_LINKS);
  chain.frustumCulled = false;
  j.root.add(chain);
  const pendant = pendantPiece(j);
  j.root.add(pendant);
  j.parts.pendant = pendant;
  j.parts.chain = chain;

  const PITCH = 1.95;
  const samples = [];
  const tangent = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const bin = new THREE.Vector3();
  const basis = new THREE.Matrix4();

  /**
   * Lay the chain along curve(a), a in [-1, 1] (a = 0 is the bottom).
   * `scale` converts millimetres to scene units. `out` is the camera-facing
   * direction used to orient alternate links.
   */
  j.setCurve = (curve, scale = 1, out = Z) => {
    samples.length = 0;
    const SEG = 240;
    let len = 0;
    let prev = null;
    for (let i = 0; i <= SEG; i++) {
      const a = -1 + (2 * i) / SEG;
      const p = curve(a, new THREE.Vector3());
      if (prev) len += p.distanceTo(prev);
      samples.push({ p, len });
      prev = p;
    }
    const pitch = PITCH * scale;
    const count = Math.min(MAX_LINKS, Math.floor(len / pitch));
    const start = (len - count * pitch) / 2;
    let seg = 0;
    for (let k = 0; k < count; k++) {
      const s = start + (k + 0.5) * pitch;
      while (seg < samples.length - 2 && samples[seg + 1].len < s) seg++;
      const A = samples[seg];
      const B = samples[seg + 1];
      const t = (s - A.len) / (B.len - A.len || 1);
      _p.lerpVectors(A.p, B.p, t);
      tangent.subVectors(B.p, A.p).normalize();
      nrm.copy(out).addScaledVector(tangent, -out.dot(tangent)).normalize();
      bin.crossVectors(tangent, nrm);
      const side = k % 2 ? nrm : bin;
      const third = new THREE.Vector3().crossVectors(tangent, side);
      basis.makeBasis(tangent, side, third);
      _q.setFromRotationMatrix(basis);
      _m.compose(_p, _q, uniform(scale));
      chain.setMatrixAt(k, _m);
    }
    chain.count = count;
    chain.instanceMatrix.needsUpdate = true;
    const bottom = curve(0, new THREE.Vector3());
    pendant.position.copy(bottom);
    pendant.scale.setScalar(scale);
  };

  // Display shape: a soft U as if resting on a bust.
  const Rx = 30;
  const Ry = 52;
  j.setCurve((a, v) => {
    const th = (a * Math.PI) / 2;
    return v.set(Rx * Math.sin(th), 20 - Ry * Math.cos(th), 8 * Math.cos(th));
  });
  j.animate = (t) => {
    pendant.rotation.z = Math.sin(t * 1.4) * 0.06;
    pendant.rotation.y = Math.sin(t * 0.7) * 0.35;
  };
  j.radius = 48;
  j.centerY = -16;
}

/* =============================================================== bangle === */

function buildKada(j) {
  const metal = j.metalMat();
  const band = { innerR: 31, thickness: 4.4, width: 9.5, exponent: 3.2 };
  j.mesh(bandGeometry({ ...band, segments: 240 }), metal);
  const ro = band.innerR + band.thickness;

  const stoneR = 1.22;
  const count = 60;
  const stones = [];
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2;
    const n = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    _q.setFromUnitVectors(Y, n);
    stones.push(compose(n.clone().multiplyScalar(ro + 0.12), _q.clone(), uniform(stoneR)));
  }
  j.instanced(roundGem(), j.gem('diamond'), stones);

  for (const z of [-1.6, 1.6]) {
    const rail = new THREE.TorusGeometry(ro + 0.05, 0.42, 10, 200);
    rail.translate(0, 0, z);
    j.mesh(rail, metal);
  }
  // Milgrain rows near both edges.
  const beads = [];
  for (const z of [-3.45, 3.45]) {
    const r = bandRadiusAt(band, z) + 0.12;
    const n = Math.floor((Math.PI * 2 * r) / 0.92);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      beads.push(compose(_p.set(Math.cos(a) * r, Math.sin(a) * r, z), _q.identity(), uniform(0.42)));
    }
  }
  j.instanced(loSphere(), metal, beads);
  j.radius = ro + 3;
}

/* ============================================================== factory === */

const BUILDERS = {
  solitaire: buildSolitaire,
  halo: buildHalo,
  studs: buildStuds,
  jhumka: buildJhumka,
  pendant: buildPendant,
  kada: buildKada,
  photo: buildPhoto,
};

/**
 * @param {object} spec  product entry from config.js
 * @param {{single?: boolean, spread?: boolean, metal?: string}} opts
 *   single = one earring (try-on); spread = a pair set further apart (360° view)
 */
export function buildJewel(spec, opts = {}) {
  const j = new Jewel({ ...spec, metal: opts.metal || spec.metal, env: opts.env || 'light' });
  BUILDERS[spec.model](j, { single: !!opts.single, spread: !!opts.spread });
  return j;
}
