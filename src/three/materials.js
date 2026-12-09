import * as THREE from 'three';
import { getStudioEnvironment } from './env.js';

const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

/* ------------------------------------------------------------------ metals */

// Base colours are close to measured reflectance (F0) of each alloy.
export const METALS = {
  yellow18: { label: '18K Yellow Gold', swatch: '#e7c27a', color: lin(1.0, 0.74, 0.34), roughness: 0.14 },
  yellow22: { label: '22K Yellow Gold', swatch: '#e9b75c', color: lin(1.0, 0.68, 0.24), roughness: 0.16 },
  rose18: { label: '18K Rose Gold', swatch: '#e7ad97', color: lin(0.97, 0.58, 0.45), roughness: 0.14 },
  white18: { label: '18K White Gold', swatch: '#dedcd8', color: lin(0.86, 0.86, 0.85), roughness: 0.1 },
};

export function createMetal(key = 'yellow18') {
  const m = METALS[key] || METALS.yellow18;
  const mat = new THREE.MeshPhysicalMaterial({
    color: m.color.clone(),
    metalness: 1,
    roughness: m.roughness,
    envMapIntensity: 1.15,
    clearcoat: 0.35,
    clearcoatRoughness: 0.08,
  });
  mat.userData.metal = key;
  return mat;
}

export function setMetal(material, key) {
  const m = METALS[key];
  if (!m) return;
  material.color.copy(m.color);
  material.roughness = m.roughness;
  material.userData.metal = key;
}

/* ------------------------------------------------------------------ pearls */

export function createPearlMaterial() {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#f3ebe0'),
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
    iridescence: 0.6,
    iridescenceIOR: 1.55,
    iridescenceThicknessMinimum: 260,
    iridescenceThicknessMaximum: 520,
    sheen: 0.6,
    sheenRoughness: 0.35,
    sheenColor: new THREE.Color('#ffd9d2'),
    envMapIntensity: 1.3,
  });
}

/* -------------------------------------------------------------------- gems */

/*
 * color: transmittance per unit of travel inside the stone (girdle radius = 1)
 * fire: exaggerates the spread between red and blue on exit
 * contrast: artistic curve on the light that comes back out
 */
export const GEMS = {
  diamond: { color: lin(1, 1, 1), ior: 2.42, dispersion: 0.044, fire: 3.0, brilliance: 1.0, body: 0.0, contrast: 1.2 },
  ruby: { color: lin(0.78, 0.07, 0.11), ior: 1.77, dispersion: 0.018, fire: 1.5, brilliance: 1.35, body: 0.04, contrast: 1.05 },
  emerald: { color: lin(0.16, 0.72, 0.36), ior: 1.58, dispersion: 0.014, fire: 1.5, brilliance: 1.4, body: 0.03, contrast: 1.05 },
};

const gemVertex = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vLocalDir;
  varying vec3 vLocalN;
  varying vec3 vRX;
  varying vec3 vRY;
  varying vec3 vRZ;
  void main() {
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    vec4 wp = m * vec4(position, 1.0);
    mat3 m3 = mat3(m);
    vRX = normalize(m3[0]);
    vRY = normalize(m3[1]);
    vRZ = normalize(m3[2]);
    vLocalPos = position;
    vLocalN = normal;
    vec3 w = isOrthographic ? -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : wp.xyz - cameraPosition;
    vLocalDir = vec3(dot(w, vRX), dot(w, vRY), dot(w, vRZ));
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/*
 * Real-time gem shading by tracing each pixel's ray through an idealised
 * round brilliant (in the stone's own space, girdle radius 1):
 *   enter through the facet -> bounce off the pavilion facets (total internal
 *   reflection) -> leave through the table or crown, refracted separately for
 *   red, green and blue (dispersion = "fire"). Light that escapes picks up the
 *   colour of the stone in proportion to the distance it travelled.
 * Cabochons (domed stones) use a simpler single-bounce model.
 */
const gemFragment = /* glsl */ `
  uniform sampler2D uEnv;
  uniform vec3 uColor;
  uniform float uIor;
  uniform float uDispersion;
  uniform float uFire;
  uniform float uBrilliance;
  uniform float uBody;
  uniform float uContrast;
  varying vec3 vLocalPos;
  varying vec3 vLocalDir;
  varying vec3 vLocalN;
  varying vec3 vRX;
  varying vec3 vRY;
  varying vec3 vRZ;

  const float PI = 3.141592653589793;
  const float TAU = 6.283185307179586;
  const float K = 0.86;        // pavilion depth
  const float TABLE_Y = 0.3;
  const float TABLE_R = 0.57;

  vec3 toWorld(vec3 d) { return normalize(vRX * d.x + vRY * d.y + vRZ * d.z); }

  vec3 env(vec3 d) {
    vec2 uv = vec2(atan(d.z, d.x) * (0.5 / PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5);
    return texture2D(uEnv, uv).rgb;
  }

  // Ray / pavilion cone (y = -K + K r, y <= 0) from inside the stone.
  float hitPavilion(vec3 p, vec3 d) {
    float k2 = 1.0 / (K * K);
    float qy = p.y + K;
    float a = d.x * d.x + d.z * d.z - d.y * d.y * k2;
    float b = 2.0 * (p.x * d.x + p.z * d.z - qy * d.y * k2);
    float c = p.x * p.x + p.z * p.z - qy * qy * k2;
    if (abs(a) < 1e-5) return -1.0;
    float disc = b * b - 4.0 * a * c;
    if (disc < 0.0) return -1.0;
    float s = sqrt(disc);
    float best = 1e9;
    for (int i = 0; i < 2; i++) {
      float t = (-b + (i == 0 ? -s : s)) / (2.0 * a);
      float y = p.y + t * d.y;
      if (t > 1e-3 && t < best && y <= 0.03 && y >= -K - 0.01) best = t;
    }
    return best < 1e8 ? best : -1.0;
  }

  // Facet normals of the pavilion. Real cutting angles differ slightly from
  // facet to facet; those small differences create the familiar pattern of
  // bright and dark "arrows" seen through the table.
  vec3 pavilionNormal(vec3 h) {
    float r = length(h.xz);
    float phi = atan(h.z, h.x);
    float k;
    if (r > 0.3) {
      float seg = TAU / 16.0;
      float idx = floor(phi / seg);
      phi = (idx + 0.5) * seg + (mod(idx, 2.0) - 0.5) * 0.12;
      k = K * (1.05 + 0.05 * mod(idx, 3.0));
    } else {
      float seg = TAU / 8.0;
      float idx = floor(phi / seg + 0.5);
      phi = idx * seg;
      k = K * (0.94 + 0.06 * mod(idx, 2.0));
    }
    return normalize(vec3(k * cos(phi), -1.0, k * sin(phi)));
  }

  vec3 crownNormal(vec3 h) {
    if (length(h.xz) < TABLE_R) return vec3(0.0, 1.0, 0.0);
    float seg = TAU / 16.0;
    float phi = (floor(atan(h.z, h.x) / seg) + 0.5) * seg;
    return normalize(vec3(0.69 * cos(phi), 1.0, 0.69 * sin(phi)));
  }

  void main() {
    vec3 V = normalize(vLocalDir);
    vec3 N = normalize(vLocalN);
    if (dot(N, V) > 0.0) N = -N;

    float F0 = pow((uIor - 1.0) / (uIor + 1.0), 2.0);
    float cosT = clamp(dot(-V, N), 0.0, 1.0);
    float fres = F0 + (1.0 - F0) * pow(1.0 - cosT, 5.0);
    vec3 refl = env(toWorld(reflect(V, N)));

    vec3 p = vLocalPos;
    vec3 d = refract(V, N, 1.0 / uIor);
    float travelled = 0.0;
    vec3 nExit = vec3(0.0, 1.0, 0.0);
    bool out_ = false;

  #ifdef CABOCHON
    // Domed stone: light reflects once off the flat back and leaves.
    travelled = 2.0 * max(0.2, p.y + 0.6);
    d = reflect(d, vec3(0.0, 1.0, 0.0));
    if (d.y < 0.0) d.y = -d.y;
    nExit = normalize(p);
  #else
    for (int i = 0; i < 5; i++) {
      if (d.y < 0.0) {
        float t = hitPavilion(p, d);
        if (t < 0.0) { out_ = true; break; }
        p += t * d;
        travelled += t;
        vec3 n = pavilionNormal(p);
        vec3 leak = refract(d, -n, uIor);
        if (dot(leak, leak) > 0.0) { d = leak; out_ = true; break; }
        d = reflect(d, n);
      } else {
        float t = max(0.0, (TABLE_Y - p.y) / max(d.y, 1e-3));
        vec3 h = p + t * d;
        travelled += t;
        vec3 n = crownNormal(h);
        vec3 o = refract(d, -n, uIor);
        p = h;
        if (dot(o, o) > 0.0) { nExit = n; break; }
        d = reflect(d, n);
      }
    }
  #endif

    vec3 col;
    if (out_) {
      // Light leaked out of the back of the stone.
      col = env(toWorld(d)) * 0.6;
    } else {
      vec3 oG = refract(d, -nExit, uIor);
      vec3 oR = refract(d, -nExit, uIor - uDispersion);
      vec3 oB = refract(d, -nExit, uIor + uDispersion);
      if (dot(oG, oG) == 0.0) oG = reflect(d, nExit);
      if (dot(oR, oR) == 0.0) oR = oG;
      if (dot(oB, oB) == 0.0) oB = oG;
      oR = normalize(oG + (oR - oG) * uFire);
      oB = normalize(oG + (oB - oG) * uFire);
      col = vec3(env(toWorld(oR)).r, env(toWorld(oG)).g, env(toWorld(oB)).b);
    }
    col = pow(max(col, 0.0), vec3(uContrast));
    // Absorption along the path (Beer-Lambert) gives coloured stones depth.
    col *= pow(uColor, vec3(0.6 + travelled * 0.9));
    col = col * uBrilliance + uColor * uBody;
    col = mix(col, refl, fres);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const gemCache = new Map();

/**
 * Gem materials are shared per (gem, environment, cut): they hold no
 * per-object state. cut: 'faceted' | 'cabochon'.
 */
export function getGemMaterial(key = 'diamond', envName = 'light', cut = 'faceted') {
  const id = `${key}:${envName}:${cut}`;
  if (gemCache.has(id)) return gemCache.get(id);
  const g = GEMS[key] || GEMS.diamond;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uEnv: { value: getStudioEnvironment(envName) },
      uColor: { value: g.color.clone() },
      uIor: { value: g.ior },
      uDispersion: { value: g.dispersion },
      uFire: { value: g.fire },
      uBrilliance: { value: g.brilliance },
      uBody: { value: g.body },
      uContrast: { value: g.contrast },
    },
    defines: cut === 'cabochon' ? { CABOCHON: '' } : {},
    vertexShader: gemVertex,
    fragmentShader: gemFragment,
  });
  mat.userData.gem = key;
  gemCache.set(id, mat);
  return mat;
}

/* ----------------------------------------------------------- misc helpers */

let shadowTexture = null;

/** Soft radial "contact shadow" used under products in the 3D viewers. */
export function getShadowTexture() {
  if (shadowTexture) return shadowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const grd = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)');
  grd.addColorStop(0.45, 'rgba(0,0,0,0.22)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 128, 128);
  shadowTexture = new THREE.CanvasTexture(c);
  shadowTexture.colorSpace = THREE.SRGBColorSpace;
  return shadowTexture;
}

/** Depth-only material: hides jewellery that is behind a finger or wrist. */
export function createOccluderMaterial() {
  return new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
}
