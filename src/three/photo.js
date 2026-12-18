import * as THREE from 'three';

/*
 * Photo pieces: cut-out photos (transparent background) shown at their real
 * size in millimetres. Used for pieces photographed in the shop instead of
 * modelled in 3D.
 *
 * spec.photo is one piece, or a pair photographed together:
 *   { src, w, h, hang }                       single piece
 *   { pair: true, left: {…}, right: {…} }     a pair: left/right as photographed
 *
 *   src   image URL (PNG/WebP with transparency, or a data: URL)
 *   w, h  real width and height of the picture in mm
 *   hang  { x, y }: where it hangs from, as a fraction of the picture (0,0 =
 *         top left). Earrings: the hook. Necklaces: top centre.
 *
 * Earrings and necklaces are flat pictures. A bangle's photo is its band
 * seen from the side (w = outer diameter, h = band width); it is wrapped
 * round a cylinder so the band curves with the wrist.
 *
 * In the try-on (`single`), an earring or bangle carries both pictures of a
 * pair and shows the one for its side of the screen: parts.setSide(left).
 * A single photo shows as is on one side and mirrored on the other.
 *
 * Like the modelled pieces: earrings have their origin at the piercing and
 * hang toward -Y, front +Z, the hanging part in a group called `drop` (so
 * the jhumka physics swings it). Bangles: the wrist runs along Z, the front
 * of the band (the photo) faces +Y.
 */

const textures = new Map();

/** One texture per picture, shared by every view that shows it. */
export function photoTexture(src) {
  let tex = textures.get(src);
  if (!tex) {
    tex = new THREE.TextureLoader().load(src);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    textures.set(src, tex);
  }
  return tex;
}

/** The left and right pictures (the same one twice for a single photo). */
export function photoPieces(photo) {
  return photo.pair ? [photo.left, photo.right] : [photo, photo];
}

function material(j, src) {
  j._photoMats ??= new Map();
  let m = j._photoMats.get(src);
  if (!m) {
    m = new THREE.MeshBasicMaterial({
      map: photoTexture(src),
      // Opaque with a cut-out edge (not blended), so the try-on's depth
      // tricks (hiding the far side behind the head or wrist) keep working.
      alphaTest: 0.5,
      alphaToCoverage: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    j._photoMats.set(src, m);
    j.otherMaterials.push(() => m.dispose());
  }
  return m;
}

/** A flat picture with its hang point at the origin. */
function plane(j, p) {
  const geo = new THREE.PlaneGeometry(p.w, p.h);
  const hx = p.hang?.x ?? 0.5;
  const hy = p.hang?.y ?? 0;
  geo.translate((0.5 - hx) * p.w, (hy - 0.5) * p.h, 0);
  j.ownGeometries.push(geo);
  return new THREE.Mesh(geo, material(j, p.src));
}

/**
 * A bangle: an open cylinder round Z, as wide as the band. The side-on
 * photo is projected onto it from +Y, so seen from the front it looks
 * exactly like the photo, and it curves away at the sides like a real band.
 */
function band(j, p) {
  const R = p.w / 2;
  const W = p.h;
  const geo = new THREE.CylinderGeometry(R, R, W, 120, 1, true);
  geo.rotateX(Math.PI / 2);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    // (0.97: stay inside the cut-out's thin transparent margin, so the band
    // has no gap at its sides.)
    uv.setXY(i, 0.5 + (0.97 * pos.getX(i)) / (2 * R), 0.5 + (0.97 * pos.getZ(i)) / W);
  }
  uv.needsUpdate = true;
  j.ownGeometries.push(geo);
  return new THREE.Mesh(geo, material(j, p.src));
}

/** One side's piece in the try-on, able to show either picture of a pair. */
function sided(j, make, photo) {
  const [L, R] = photoPieces(photo);
  const drop = new THREE.Group();
  const left = make(j, L);
  drop.add(left);
  let right = null;
  if (photo.pair) {
    right = make(j, R);
    right.visible = false;
    drop.add(right);
  }
  const setSide = (onLeft) => {
    if (right) {
      left.visible = onLeft;
      right.visible = !onLeft;
    } else left.scale.x = onLeft ? 1 : -1;
  };
  return { drop, setSide, size: Math.max(L.w, L.h, R.w, R.h) };
}

export function buildPhoto(j, { single, spread }) {
  const photo = j.spec.photo;
  const kind = j.spec.tryOn;
  const [L, R] = photoPieces(photo);

  if (kind === 'necklace') {
    const mesh = plane(j, L);
    const drop = new THREE.Group();
    drop.add(mesh);
    j.root.add(drop);
    j.parts.necklace = drop;
    j.animate = (t) => {
      drop.rotation.z = Math.sin(t * 1.1) * 0.025;
    };
    j.radius = Math.max(L.w, L.h) * 0.6;
    return;
  }

  const isBangle = kind === 'bangle';
  const make = isBangle ? band : plane;

  if (single) {
    // Try-on: one ear or one wrist.
    const s = sided(j, make, photo);
    j.root.add(s.drop);
    j.parts.setSide = s.setSide;
    if (!isBangle) Object.assign(j.parts, { drop: s.drop, bell: s.drop });
    j.radius = s.size * 0.6;
    return;
  }

  // Product views: the piece, or the pair side by side.
  const a = make(j, L);
  const b = photo.pair ? make(j, R) : make(j, L);
  if (!photo.pair) b.scale.x = -1;

  if (isBangle) {
    // Lying flat, seen from the side: the band (photo) faces the viewer.
    const stand = new THREE.Group();
    stand.rotation.x = Math.PI / 2;
    if (photo.pair) {
      const gap = (L.w + R.w) / 4 + 4;
      a.position.x = -gap;
      b.position.x = gap;
      stand.add(a, b);
    } else stand.add(a);
    j.root.add(stand);
    j.radius = photo.pair ? (L.w + R.w) * 0.6 : L.w * 0.6;
    return;
  }

  // Earrings, side by side.
  const da = new THREE.Group();
  const db = new THREE.Group();
  da.add(a);
  db.add(b);
  const pa = new THREE.Group();
  const pb = new THREE.Group();
  pa.add(da);
  pb.add(db);
  const gap = Math.max(L.w, R.w) * 0.5 + (spread ? 5 : 3);
  pa.position.x = -gap;
  pb.position.x = gap;
  j.root.add(pa, pb);
  j.parts.pieces = [
    { drop: da, bell: da },
    { drop: db, bell: db },
  ];
  j.animate = (t) => {
    da.rotation.z = Math.sin(t * 1.7) * 0.06;
    db.rotation.z = Math.sin(t * 1.7 + 0.9) * 0.06;
  };
  j.radius = Math.max(L.w, L.h, R.w, R.h) * 0.8;
}
