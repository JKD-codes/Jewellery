/*
 * Which way "down" points in the try-on scene.
 *
 * A laptop webcam sits level, so gravity is simply the bottom of the
 * picture. A phone is held at an angle: rolled a little, tilted back below
 * the chin. Real jewellery hangs along true gravity, not along the screen,
 * so on devices with an orientation sensor this follows the phone's tilt.
 *
 * `gravity` is a unit vector in the scene's axes (x right, y up, z toward
 * the viewer, as seen in the mirrored selfie view). The physics reads it
 * every step; nothing else needs to know where it came from.
 */
export const gravity = { x: 0, y: -1, z: 0 };

const D2R = Math.PI / 180;
const target = { x: 0, y: -1, z: 0 };
let listening = false;
let wanted = false;
let granted = !needsPermission();
let lastEvent = 0;

function needsPermission() {
  return typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
}

function screenAngle() {
  const a = globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0;
  return Number.isFinite(+a) ? +a : 0;
}

/**
 * Device tilt (W3C angles, degrees) and screen rotation -> gravity in scene
 * axes. Exported for tests.
 */
export function gravityFromTilt(beta, gamma, angle = 0, out = {}) {
  const b = beta * D2R;
  const g = gamma * D2R;
  // Down in device axes: x to the right edge, y to the top edge, z out of
  // the screen toward the user.
  let x = Math.cos(b) * Math.sin(g);
  let y = -Math.sin(b);
  const z = -Math.cos(b) * Math.cos(g);
  // Held sideways, the picture is turned against the device's own axes.
  const a = angle * D2R;
  const c = Math.cos(a);
  const s = Math.sin(a);
  [x, y] = [x * c - y * s, x * s + y * c];
  // The selfie view is a mirror of the world through the screen: x and y
  // stay put and nearer the camera (away from the user) is +z.
  out.x = x;
  out.y = y;
  out.z = -z;
  return out;
}

function onOrientation(e) {
  if (e.beta == null || e.gamma == null) return;
  gravityFromTilt(e.beta, e.gamma, screenAngle(), target);
  // A device lying flat would make "down" point straight through the
  // picture. Nobody tries jewellery on like that; it is more likely a
  // sensor in a laptop's base reporting the desk. Fade to the screen's down.
  const w = Math.min(1, Math.max(0, (-target.y - 0.3) / 0.25));
  if (w < 1) {
    target.x *= w;
    target.y = target.y * w - (1 - w);
    target.z *= w;
    const n = Math.hypot(target.x, target.y, target.z) || 1;
    target.x /= n;
    target.y /= n;
    target.z /= n;
  }
  lastEvent = performance.now();
}

function listen() {
  if (listening || !granted || typeof window === 'undefined') return;
  window.addEventListener('deviceorientation', onOrientation);
  listening = true;
}

/**
 * iOS shares motion data only after asking, and only from a tap. Call this
 * straight from the click that opens the try-on.
 */
export function requestMotionAccess() {
  if (granted || !needsPermission()) return;
  DeviceOrientationEvent.requestPermission()
    .then((state) => {
      granted = state === 'granted';
      if (granted && wanted) listen();
    })
    .catch(() => {});
}

export function startGravity() {
  wanted = true;
  listen();
}

export function stopGravity() {
  wanted = false;
  if (listening) window.removeEventListener('deviceorientation', onOrientation);
  listening = false;
  lastEvent = 0;
  Object.assign(gravity, { x: 0, y: -1, z: 0 });
  Object.assign(target, gravity);
}

const SCREEN_DOWN = { x: 0, y: -1, z: 0 };

/**
 * Eases `gravity` toward the latest sensor reading (sensor noise and hand
 * tremor are not real changes of "down"). Without a sensor, or with
 * `live` false (a photo, taken who knows how), it is the bottom of the
 * screen. Some sensors report only changes, so a reading is kept until the
 * next one.
 */
export function updateGravity(dt, live = true) {
  const goal = live && lastEvent ? target : SCREEN_DOWN;
  const k = 1 - Math.exp(-dt * 2 * Math.PI * 2);
  gravity.x += (goal.x - gravity.x) * k;
  gravity.y += (goal.y - gravity.y) * k;
  gravity.z += (goal.z - gravity.z) * k;
  const n = Math.hypot(gravity.x, gravity.y, gravity.z) || 1;
  gravity.x /= n;
  gravity.y /= n;
  gravity.z /= n;
}
