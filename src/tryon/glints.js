import * as THREE from 'three';

/*
 * Diamond glints for the try-on.
 *
 * On camera a diamond flashes: as it moves, one facet after another sends a
 * light straight into the lens for a moment, and the camera records that as
 * a small star. A stud in a selfie is only a few pixels across, too small to
 * show its facets, so the studio draws those flashes over the stones: a star
 * on each stone that brightens when the stone's angle to the camera lines a
 * facet up with the lens. It twinkles as the wearer moves, and slowly on its
 * own, as a real stone does with the small movements nobody notices.
 */

const TAU = Math.PI * 2;
const VIEW = new THREE.Vector3(0, 0, 1); // toward the viewer, in the scene
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

// Faint fire in some of the flashes (the centre stays white).
const TINTS = [0xffffff, 0xffffff, 0xd6e6ff, 0xfff0d8, 0xeadfff, 0xffffff];

let starTexture = null;

function getStarTexture() {
  if (starTexture) return starTexture;
  const S = 128;
  const h = S / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.globalCompositeOperation = 'lighter';
  const glow = (r, stops) => {
    const g = ctx.createRadialGradient(h, h, 0, h, h, r);
    stops.forEach(([at, a]) => g.addColorStop(at, `rgba(255,255,255,${a})`));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  };
  // Drawn bold: on screen a star is only some 15-30 px across.
  glow(h * 0.6, [[0, 0.55], [0.25, 0.18], [1, 0]]);
  glow(h * 0.2, [[0, 1], [0.4, 0.85], [1, 0]]);
  // Rays: four long ones and four short diagonals, tapering.
  const ray = (angle, len, width, alpha) => {
    ctx.save();
    ctx.translate(h, h);
    ctx.rotate(angle);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, `rgba(255,255,255,${alpha})`);
    g.addColorStop(0.4, `rgba(255,255,255,${alpha * 0.55})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -width);
    ctx.quadraticCurveTo(len * 0.25, -width * 0.2, len, 0);
    ctx.quadraticCurveTo(len * 0.25, width * 0.2, 0, width);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  for (let k = 0; k < 4; k++) ray((k * TAU) / 4, h * 0.98, 4.5, 1);
  for (let k = 0; k < 4; k++) ray((k * TAU) / 4 + TAU / 8, h * 0.5, 3, 0.55);
  starTexture = new THREE.CanvasTexture(c);
  starTexture.colorSpace = THREE.SRGBColorSpace;
  return starTexture;
}

/** Small seeded random numbers, so each earring twinkles the same way every time. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Glints {
  /**
   * spec: { parent, points: [{ p, n, r }] } as a jewel's parts.glints gives it:
   * each stone's table (in the parent's mm), which way it faces, its radius.
   * The first point is the centre stone.
   */
  constructor(spec, seed = 1) {
    this.parent = spec.parent;
    const rnd = random(seed * 7919 + 17);
    this.items = spec.points.map((pt, i) => {
      const centre = i === 0;
      const mat = new THREE.SpriteMaterial({
        map: getStarTexture(),
        color: centre ? 0xffffff : TINTS[Math.floor(rnd() * TINTS.length)],
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      });
      // The same camera draws every star: rays at (nearly) one angle.
      mat.rotation = 0.24 + (rnd() - 0.5) * 0.16;
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.parent.add(sprite);
      return {
        pt,
        centre,
        sprite,
        mat,
        // A facet's direction: it flashes when the view crosses it.
        facet: new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).normalize(),
        rate: 24 + rnd() * 16, // flashes per radian of turn (roughly)
        drift: 0.35 + rnd() * 0.5, // and slowly by themselves (rad/s)
        phase: rnd() * TAU,
      };
    });
  }

  /** Behind the head stand-ins (far ear) or always in front (near ear). */
  setDepthTest(on) {
    for (const it of this.items) it.mat.depthTest = on;
  }

  /** t in seconds; pxPerMm = how big a millimetre of the piece is on screen. */
  update(t, pxPerMm) {
    if (!(pxPerMm > 0)) return;
    // The direction to the camera, in the piece's own frame.
    this.parent.updateWorldMatrix(true, false);
    this.parent.getWorldQuaternion(_q).invert();
    const v = _v.copy(VIEW).applyQuaternion(_q);
    for (const it of this.items) {
      const { pt, sprite } = it;
      // Only a stone that faces the camera can flash into it.
      const face = smooth(-0.05, 0.6, v.dot(pt.n));
      const s = Math.sin(v.dot(it.facet) * it.rate + t * it.drift + it.phase);
      let I = Math.pow(0.5 + 0.5 * s, 20);
      // The centre stone always holds a little light.
      if (it.centre) I = 0.4 + 0.6 * I;
      I *= face;
      sprite.visible = I > 0.02;
      if (!sprite.visible) continue;
      it.mat.opacity = Math.min(1, I * 1.2);
      // Sized from the stone, but never so small it can't be seen.
      const grow = 0.5 + 0.5 * I;
      const px = Math.max(pt.r * (it.centre ? 7 : 9) * pxPerMm, it.centre ? 26 : 15) * grow;
      sprite.scale.setScalar(px / pxPerMm);
      // Just in front of the stone (toward the camera), so the stone itself
      // never cuts the star.
      sprite.position.copy(pt.p).addScaledVector(v, pt.r * 1.5 + 0.5);
    }
  }

  dispose() {
    for (const it of this.items) {
      it.sprite.removeFromParent();
      it.mat.dispose();
    }
  }
}
