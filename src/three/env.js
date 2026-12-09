import * as THREE from 'three';

/**
 * Procedural HDR "jewellery studio" environments.
 *
 * Jewellery photography is all about what the metal and the facets reflect:
 * big softboxes, thin strip lights, a few pin-point sparkles and black
 * "flags" that draw crisp dark lines across polished surfaces. We paint that
 * into a half-float equirectangular texture (values well above 1.0) on the
 * CPU, so the same map drives the PBR metals (scene.environment) and the gem
 * shader, and can be shared by every renderer on the page.
 *
 *  dark  - black studio, for pieces shown on dark backgrounds
 *  light - white light tent with dark flags, for light backgrounds
 *  room  - softer, mid-grey surroundings for the camera try-on
 */

const W = 1024;
const H = 512;

// Bright pin-point lights shared by every preset: diamond sparkle.
const SPARKLES = [
  [0.32, 0.72, 0.62, 0.035, 26],
  [-0.24, 0.34, 0.94, 0.03, 22],
  [0.56, 0.48, 0.3, 0.03, 20],
  [-0.62, 0.76, 0.18, 0.035, 24],
  [0.12, 0.9, -0.42, 0.03, 20],
  [-0.08, 0.18, 1.0, 0.025, 16],
  [0.75, 0.62, 0.1, 0.028, 18],
  [-0.4, 0.55, -0.7, 0.03, 18],
  [0.2, 0.42, 0.88, 0.022, 18],
  [-0.45, 0.85, 0.3, 0.025, 20],
].map(([x, y, z, size, power]) => ({ dir: [x, y, z], size, power, round: true }));

const PRESETS = {
  dark: {
    base: (dy) => (dy >= 0 ? 0.055 + 0.06 * Math.pow(dy, 0.7) : 0.05 * (1 + dy) + 0.012),
    tint: [1.0, 0.95, 0.9],
    lights: [
      { dir: [-0.55, 0.55, 0.65], hw: 0.36, hh: 0.26, power: 4.2, tint: [1.0, 0.96, 0.9] },
      { dir: [0.72, 0.18, 0.62], hw: 0.09, hh: 0.62, power: 4.0, tint: [0.93, 0.96, 1.0] },
      { dir: [0.0, 1.0, 0.12], hw: 0.5, hh: 0.5, power: 2.6, tint: [1.0, 0.98, 0.95] },
      { dir: [-0.82, 0.28, -0.5], hw: 0.08, hh: 0.7, power: 6.0, tint: [1.0, 0.97, 0.92] },
      { dir: [0.82, 0.3, -0.48], hw: 0.08, hh: 0.7, power: 5.0, tint: [0.95, 0.97, 1.0] },
      { dir: [0.0, -0.42, 1.0], hw: 0.62, hh: 0.12, power: 0.9, tint: [1.0, 0.9, 0.78] },
      { dir: [-0.9, -0.05, 0.42], hw: 0.06, hh: 0.3, power: 3.0 },
      // White card around the camera, with a dark hole for the lens.
      { dir: [0.0, 0.08, 1.0], hw: 0.42, hh: 0.24, power: 1.5 },
      { dir: [0.0, 0.0, 1.0], size: 0.06, dark: 0.7, round: true },
      ...SPARKLES,
    ],
  },
  light: {
    // Light tent: soft bright walls, large white panels and black flags.
    base: (dy) => (dy >= 0 ? 0.3 + 0.22 * Math.pow(dy, 0.8) : 0.2 + 0.1 * dy),
    tint: [1.0, 0.97, 0.93],
    lights: [
      { dir: [0.0, 1.0, 0.1], hw: 0.55, hh: 0.55, power: 2.6 },
      { dir: [-0.55, 0.5, 0.67], hw: 0.34, hh: 0.24, power: 3.4, tint: [1.0, 0.97, 0.92] },
      { dir: [0.72, 0.2, 0.62], hw: 0.08, hh: 0.6, power: 4.0 },
      { dir: [0.45, 0.35, -0.8], hw: 0.3, hh: 0.3, power: 2.4 },
      { dir: [-0.85, 0.2, -0.45], hw: 0.07, hh: 0.6, power: 4.0 },
      { dir: [0.0, -0.5, 0.85], hw: 0.7, hh: 0.14, power: 1.2, tint: [1.0, 0.95, 0.88] },
      { dir: [0.0, 0.1, 1.0], hw: 0.5, hh: 0.28, power: 2.4 },
      { dir: [0.0, 0.0, 1.0], size: 0.06, dark: 0.7, round: true },
      // Black flags: dark cards that draw crisp edges on polished metal.
      { dir: [-0.92, 0.05, 0.38], hw: 0.16, hh: 0.8, dark: 0.97 },
      { dir: [0.9, 0.0, -0.1], hw: 0.22, hh: 0.85, dark: 0.95 },
      { dir: [0.3, 0.1, -0.95], hw: 0.14, hh: 0.75, dark: 0.95 },
      { dir: [0.0, -0.22, 1.0], hw: 1.3, hh: 0.09, dark: 0.92 },
      { dir: [-0.3, 0.62, -0.72], hw: 0.1, hh: 0.45, dark: 0.9 },
      { dir: [0.55, 0.55, 0.62], hw: 0.06, hh: 0.3, dark: 0.9 },
      ...SPARKLES,
    ],
  },
  room: {
    base: (dy) => (dy >= 0 ? 0.32 + 0.2 * Math.pow(dy, 0.8) : 0.18 + 0.1 * dy),
    tint: [1.0, 0.95, 0.88],
    lights: [
      { dir: [0.0, 1.0, 0.25], hw: 0.55, hh: 0.4, power: 2.4 },
      { dir: [-0.6, 0.45, 0.65], hw: 0.3, hh: 0.22, power: 2.4, tint: [1.0, 0.95, 0.88] },
      { dir: [0.75, 0.2, 0.6], hw: 0.09, hh: 0.55, power: 2.6 },
      { dir: [0.0, 0.1, 1.0], hw: 0.5, hh: 0.3, power: 1.8 },
      { dir: [0.0, 0.0, 1.0], size: 0.06, dark: 0.7, round: true },
      { dir: [-0.9, 0.05, 0.35], hw: 0.12, hh: 0.7, dark: 0.9 },
      { dir: [0.85, 0.0, -0.2], hw: 0.18, hh: 0.8, dark: 0.85 },
      { dir: [0.0, -0.3, 1.0], hw: 1.0, hh: 0.08, dark: 0.7 },
      ...SPARKLES,
    ],
  },
};

function normalize(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const cache = {};

export function getStudioEnvironment(name = 'dark') {
  if (cache[name]) return cache[name];
  const preset = PRESETS[name] || PRESETS.dark;

  const lights = preset.lights.map((L) => {
    const c = normalize(L.dir);
    const worldUp = Math.abs(c[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const d = dot(worldUp, c);
    const t = normalize([worldUp[0] - c[0] * d, worldUp[1] - c[1] * d, worldUp[2] - c[2] * d]);
    const right = cross(t, c);
    return { ...L, c, t, right, tint: L.tint || [1, 1, 1] };
  });
  // Darkening flags are applied after the additive lights.
  lights.sort((a, b) => (a.dark ? 1 : 0) - (b.dark ? 1 : 0));

  const data = new Uint16Array(W * H * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;
  const [tr, tg, tb] = preset.tint;

  for (let j = 0; j < H; j++) {
    const el = ((j + 0.5) / H - 0.5) * Math.PI;
    const dy = Math.sin(el);
    const ce = Math.cos(el);
    const base = preset.base(dy);
    for (let i = 0; i < W; i++) {
      // Same convention as three.js equirectUv(): u = atan(z, x) / 2PI + 0.5
      const az = ((i + 0.5) / W - 0.5) * Math.PI * 2;
      const dx = ce * Math.cos(az);
      const dz = ce * Math.sin(az);

      let r = base * tr;
      let g = base * tg;
      let b = base * tb;

      for (const L of lights) {
        const z = dx * L.c[0] + dy * L.c[1] + dz * L.c[2];
        if (z <= 0.05) continue;
        const x = dx * L.right[0] + dy * L.right[1] + dz * L.right[2];
        const y = dx * L.t[0] + dy * L.t[1] + dz * L.t[2];
        const ax = Math.atan2(x, z);
        const ay = Math.atan2(y, z);
        let m;
        if (L.round) {
          m = 1 - smoothstep(L.size * 0.55, L.size, Math.hypot(ax, ay));
        } else {
          const soft = L.dark ? 0.06 : 0.035;
          m =
            (1 - smoothstep(L.hw - soft, L.hw + soft, Math.abs(ax))) *
            (1 - smoothstep(L.hh - soft, L.hh + soft, Math.abs(ay)));
          if (!L.dark) m *= 0.8 + 0.2 * (1 - Math.min(1, Math.hypot(ax / L.hw, ay / L.hh)));
        }
        if (m <= 0) continue;
        if (L.dark) {
          const k = 1 - L.dark * m;
          r *= k;
          g *= k;
          b *= k;
        } else {
          const p = L.power * m;
          r += p * L.tint[0];
          g += p * L.tint[1];
          b += p * L.tint[2];
        }
      }

      const k = (j * W + i) * 4;
      data[k] = toHalf(r);
      data[k + 1] = toHalf(g);
      data[k + 2] = toHalf(b);
      data[k + 3] = toHalf(1);
    }
  }

  const texture = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  cache[name] = texture;
  return texture;
}
