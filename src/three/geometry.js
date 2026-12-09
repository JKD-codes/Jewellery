import * as THREE from 'three';

/**
 * Faceted brilliant-cut stone with real round-brilliant proportions
 * (table 57%, crown ~34.5 deg, pavilion ~40.8 deg): table, 8 stars,
 * 8 bezels, 16 upper girdle facets, girdle, 16 lower girdle and 8 pavilion
 * mains. Girdle radius is 1, table faces +Y.
 *
 * `outline(theta)` scales the radius per angle to make fancy shapes
 * (oval, pear...). `girdleSubdiv` adds girdle points for smoother outlines.
 */
export function brilliantGeometry({ outline = null, segments = 8, girdleSubdiv = 2 } = {}) {
  const n = segments;
  const g = girdleSubdiv;
  const TABLE_R = 0.57;
  const TABLE_Y = 0.3;
  const STAR_R = 0.78;
  const GIRDLE = 0.018;
  const LOWER_R = 0.22;
  const CULET_Y = -0.86;

  const crownY = (r) => GIRDLE + (TABLE_Y - GIRDLE) * (1 - (r - TABLE_R) / (1 - TABLE_R));
  const pavY = (r) => -GIRDLE + (CULET_Y + GIRDLE) * (1 - r);
  const step = (Math.PI * 2) / n;
  const P = (r, a, y) => {
    const s = outline ? outline(a) : 1;
    return [Math.cos(a) * r * s, y, Math.sin(a) * r * s];
  };
  const T = (i) => P(TABLE_R, i * step, TABLE_Y);
  const S = (i) => P(STAR_R, (i + 0.5) * step, crownY(STAR_R));
  const G = (i, j) => P(1, (i + j / g) * step, GIRDLE);
  const L = (i, j) => P(1, (i + j / g) * step, -GIRDLE);
  const M = (i) => P(LOWER_R, (i + 0.5) * step, pavY(LOWER_R));
  const top = [0, TABLE_Y, 0];
  const culet = [0, CULET_Y, 0];

  const pos = [];
  const centre = [0, -0.25, 0];
  const tri = (a, b, c) => {
    // Make every facet face outward (the stone is convex).
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nx = ab[1] * ac[2] - ab[2] * ac[1];
    const ny = ab[2] * ac[0] - ab[0] * ac[2];
    const nz = ab[0] * ac[1] - ab[1] * ac[0];
    const cx = (a[0] + b[0] + c[0]) / 3 - centre[0];
    const cy = (a[1] + b[1] + c[1]) / 3 - centre[1];
    const cz = (a[2] + b[2] + c[2]) / 3 - centre[2];
    if (nx * cx + ny * cy + nz * cz < 0) pos.push(...a, ...c, ...b);
    else pos.push(...a, ...b, ...c);
  };

  for (let i = 0; i < n; i++) {
    tri(top, T(i), T(i + 1)); // table
    tri(T(i), T(i + 1), S(i)); // star
    tri(T(i), S(i), G(i, 0)); // bezel (half)
    tri(T(i + 1), G(i + 1, 0), S(i)); // bezel (half)
    for (let j = 0; j < g; j++) {
      tri(S(i), G(i, j), G(i, j + 1)); // upper girdle
      tri(G(i, j), G(i, j + 1), L(i, j + 1)); // girdle band
      tri(G(i, j), L(i, j + 1), L(i, j));
      tri(M(i), L(i, j), L(i, j + 1)); // lower girdle
    }
    tri(L(i, 0), M(i), culet); // pavilion main (half)
    tri(M(i), L(i, g), culet); // pavilion main (half)
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals(); // non-indexed -> flat facets
  return geo;
}

/** Outline helpers for brilliantGeometry(). */
export const outlines = {
  /** Oval elongated along local Z (along the finger on a ring). */
  oval: (ratio = 1.35) => (a) => 1 / Math.sqrt(Math.cos(a) ** 2 + (Math.sin(a) / ratio) ** 2),
  /** Pear / teardrop with the point along local +X. */
  pear: (a) => {
    const c = Math.cos(a);
    return 0.95 + 0.8 * Math.pow(Math.max(c, 0), 3.5) - 0.03 * Math.max(-c, 0);
  },
};

/** Polished dome ("cabochon"), flat side down, top +Y. Radius 1. */
export function cabochonGeometry(height = 0.6, segments = 32) {
  const geo = new THREE.SphereGeometry(1, segments, Math.round(segments / 2), 0, Math.PI * 2, 0, Math.PI / 2);
  geo.scale(1, height, 1);
  return geo;
}

/** Make a lathe profile counter-clockwise in (r, y) so normals face out. */
function ccw(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area < 0 ? points.slice().reverse() : points;
}

export function latheGeometry(points, segments = 96) {
  return new THREE.LatheGeometry(ccw(points), segments);
}

/**
 * Comfort-fit band. The finger hole runs along Z; the top of the band is +Y.
 * `exponent` 2 = oval cross-section, 4+ = flatter "rounded rectangle".
 */
export function bandGeometry({ innerR, thickness, width, exponent = 3, segments = 180 }) {
  const a = thickness / 2;
  const b = width / 2;
  const rc = innerR + a;
  const pts = [];
  const N = 56;
  for (let k = 0; k < N; k++) {
    const t = (k / N) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const x = rc + a * Math.sign(c) * Math.pow(Math.abs(c), 2 / exponent);
    const y = b * Math.sign(s) * Math.pow(Math.abs(s), 2 / exponent);
    pts.push(new THREE.Vector2(x, y));
  }
  pts.push(pts[0].clone());
  const geo = latheGeometry(pts, segments);
  geo.rotateX(Math.PI / 2);
  return geo;
}

/** Radius of a bandGeometry() outer surface at axial offset z. */
export function bandRadiusAt({ innerR, thickness, width, exponent = 3 }, z) {
  const a = thickness / 2;
  const b = width / 2;
  const s = Math.min(1, Math.abs(z) / b) ** (exponent / 2);
  const c = Math.sqrt(Math.max(0, 1 - s * s));
  return innerR + a + a * Math.pow(c, 2 / exponent);
}

/** A tube with rounded ends along a list of points. */
export function clawGeometry(points, radius, tubular = 24) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const tube = new THREE.TubeGeometry(curve, tubular, radius, 10, false);
  const tip = new THREE.SphereGeometry(radius * 1.12, 14, 10);
  const end = curve.getPoint(1);
  tip.translate(end.x, end.y, end.z);
  const start = new THREE.SphereGeometry(radius, 10, 8);
  const s = curve.getPoint(0);
  start.translate(s.x, s.y, s.z);
  return mergeGeometries([tube, tip, start]);
}

/** Minimal merge for non-indexed / indexed geometries with position+normal. */
export function mergeGeometries(list) {
  const pos = [];
  const nor = [];
  for (const g0 of list) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return out;
}
