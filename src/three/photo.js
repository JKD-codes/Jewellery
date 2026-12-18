import * as THREE from 'three';

/*
 * Photo pieces: a cut-out photo (transparent background) shown at its real
 * size in millimetres, on a flat plane. Used for earrings, pendants and
 * necklaces that were photographed in the shop instead of modelled in 3D.
 *
 * spec.photo = {
 *   src:  image URL (PNG/WebP with transparency, or a data: URL),
 *   w, h: real width and height of the picture in mm,
 *   hang: { x, y } where the piece hangs from, as a fraction of the picture
 *         (0,0 = top left). Earrings: the hook. Necklaces: top centre.
 * }
 *
 * Like the modelled pieces, an earring has its origin at the piercing and
 * hangs toward -Y with its front facing +Z. The hanging part is a group
 * called `drop`, so the existing JhumkaSway physics swings it.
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

function photoPiece(j) {
  const ph = j.spec.photo;
  const w = ph.w;
  const h = ph.h;
  const hx = ph.hang?.x ?? 0.5;
  const hy = ph.hang?.y ?? 0;

  j._photoMat ??= new THREE.MeshBasicMaterial({
    map: photoTexture(ph.src),
    // Opaque with a cut-out edge (not blended), so the try-on's depth
    // tricks (hiding the far earring behind the head) keep working.
    alphaTest: 0.5,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const geo = new THREE.PlaneGeometry(w, h);
  // Put the hang point at the origin.
  geo.translate((0.5 - hx) * w, (hy - 0.5) * h, 0);
  j.ownGeometries.push(geo);

  const drop = new THREE.Group();
  const mesh = new THREE.Mesh(geo, j._photoMat);
  drop.add(mesh);
  const piece = new THREE.Group();
  piece.add(drop);
  return { piece, drop, mesh };
}

export function buildPhoto(j, { single, spread }) {
  const ph = j.spec.photo;
  const size = Math.max(ph.w, ph.h);
  j.otherMaterials.push(() => j._photoMat?.dispose());

  if (j.spec.tryOn === 'necklace') {
    const { piece, drop } = photoPiece(j);
    j.root.add(piece);
    j.parts.necklace = drop;
    j.animate = (t) => {
      drop.rotation.z = Math.sin(t * 1.1) * 0.025;
    };
    j.radius = size * 0.6;
    return;
  }

  // Earrings.
  if (single) {
    const { piece, drop, mesh } = photoPiece(j);
    j.root.add(piece);
    Object.assign(j.parts, { drop, bell: drop });
    // The other ear wears the mirror image.
    j.parts.flip = () => (mesh.scale.x = -1);
    j.radius = size * 0.6;
    return;
  }

  // A pair, side by side, for the product views.
  const a = photoPiece(j);
  const b = photoPiece(j);
  b.mesh.scale.x = -1;
  const gap = ph.w * 0.5 + (spread ? 5 : 3);
  a.piece.position.x = -gap;
  b.piece.position.x = gap;
  j.root.add(a.piece, b.piece);
  j.parts.pieces = [
    { drop: a.drop, bell: a.drop },
    { drop: b.drop, bell: b.drop },
  ];
  j.animate = (t) => {
    a.drop.rotation.z = Math.sin(t * 1.7) * 0.06;
    b.drop.rotation.z = Math.sin(t * 1.7 + 0.9) * 0.06;
  };
  j.radius = size * 0.8;
}
