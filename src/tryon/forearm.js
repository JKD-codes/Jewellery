/*
 * Which way the forearm runs, read from the picture.
 *
 * The hand tracker finds the hand but not the arm. Bend the wrist and the
 * hand no longer points along the forearm, so a bangle laid along the hand
 * tilts off the arm, and slides "up the arm" into empty space. The forearm
 * is easy to see, though: a band of the wrist's own colour, about a wrist
 * wide, running away from the wrist, with something else on both sides.
 * The finder sweeps arcs around the wrist, finds where each crosses the
 * arm, and takes the line through the middles. When the picture cannot tell
 * (a sleeve, skin behind the arm, the arm pointing at the camera) it says
 * so, and the hand's line is kept.
 *
 * Works in millimetres at the wrist (from the hand's known size), so it
 * behaves the same near and far from the camera.
 */

const N = 96; // the patch around the wrist is read at N x N pixels
const REACH = 115; // patch half-size (mm)
const RADII = [40, 60, 80, 100]; // arcs around the wrist (mm)
const STEP = (2 * Math.PI) / 180;
const SPAN = Math.PI / 2; // either side of the hand's line
const ARC_N = Math.round((2 * SPAN) / STEP) + 1;
const ON = 0.35; // "looks like the wrist"
const MAX_BEND = (80 * Math.PI) / 180;

export class ForearmFinder {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = N;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  /**
   * pic: the picture the hand was found in (canvas or image), w x h pixels.
   * wrist, knuckle: landmarks 0 and 9 in picture pixels; mm: picture pixels
   * per millimetre at the wrist. Returns { angle, score, shift }: the
   * forearm's direction as a turn (radians, picture axes: x right, y down)
   * from the line knuckle -> wrist, and the step (mm, picture axes) from the
   * wrist point onto the middle of the arm; or null if the picture cannot tell.
   */
  find(pic, w, h, wrist, knuckle, mm) {
    let hx = wrist[0] - knuckle[0];
    let hy = wrist[1] - knuckle[1];
    const hl = Math.hypot(hx, hy);
    if (!(mm > 0.05) || hl < 4) return null;
    hx /= hl;
    hy /= hl;

    // Read the patch around the wrist, shifted toward the arm.
    const R = REACH * mm;
    const cx = wrist[0] + hx * 45 * mm;
    const cy = wrist[1] + hy * 45 * mm;
    const s = N / (2 * R);
    const ox = cx - R;
    const oy = cy - R;
    let d;
    try {
      this.ctx.clearRect(0, 0, N, N);
      // Only the part of the patch inside the picture is drawn; the rest
      // stays transparent and counts as unknown.
      const x0 = Math.max(0, ox);
      const y0 = Math.max(0, oy);
      const x1 = Math.min(w, cx + R);
      const y1 = Math.min(h, cy + R);
      if (x1 - x0 < 2 || y1 - y0 < 2) return null;
      this.ctx.drawImage(pic, x0, y0, x1 - x0, y1 - y0, (x0 - ox) * s, (y0 - oy) * s, (x1 - x0) * s, (y1 - y0) * s);
      d = this.ctx.getImageData(0, 0, N, N).data;
    } catch {
      return null; // not readable (not ready, or from another origin)
    }

    // Colour as luma and two colour-difference channels.
    const ycc = (px, py, out) => {
      const i = Math.floor((py - oy) * s);
      const j = Math.floor((px - ox) * s);
      if (i < 0 || j < 0 || i >= N || j >= N) return false;
      const k = (i * N + j) * 4;
      if (d[k + 3] < 200) return false;
      const Y = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
      out[0] = Y;
      out[1] = d[k + 2] - Y;
      out[2] = d[k] - Y;
      return true;
    };
    const c = [0, 0, 0];

    // The wrist's own colour: a small grid of samples on the wrist.
    const ref = [0, 0, 0];
    let n = 0;
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        if (!ycc(wrist[0] + (a * hx - b * hy) * 6 * mm, wrist[1] + (a * hy + b * hx) * 6 * mm, c)) continue;
        ref[0] += c[0];
        ref[1] += c[1];
        ref[2] += c[2];
        n++;
      }
    }
    if (n < 5) return null;
    ref[0] /= n;
    ref[1] /= n;
    ref[2] /= n;
    // Brightness changes along an arm with the light; its hue barely does.
    const like = (px, py) => {
      if (!ycc(px, py, c)) return -1;
      const e = ((c[0] - ref[0]) / 45) ** 2 + ((c[1] - ref[1]) / 11) ** 2 + ((c[2] - ref[2]) / 11) ** 2;
      return Math.exp(-0.5 * e);
    };
    // Sweep arcs around the wrist, nearer to further. Each crosses the
    // forearm once: a run of the wrist's colour about a forearm wide. The
    // middles of those runs line up along the arm.
    const arcs = [];
    const profiles = [];
    let guess = 0;
    for (const r of RADII) {
      const prof = new Float32Array(ARC_N);
      for (let k = 0; k < ARC_N; k++) {
        const phi = -SPAN + k * STEP;
        const ux = hx * Math.cos(phi) - hy * Math.sin(phi);
        const uy = hx * Math.sin(phi) + hy * Math.cos(phi);
        prof[k] = like(wrist[0] + ux * r * mm, wrist[1] + uy * r * mm);
      }
      profiles.push(prof);
      const on = (k) => prof[k] >= ON || (k > 0 && k < ARC_N - 1 && prof[k - 1] >= ON && prof[k + 1] >= ON);
      let pick = null;
      for (let a = 0; a < ARC_N; a++) {
        if (!on(a)) continue;
        let b = a;
        while (b + 1 < ARC_N && on(b + 1)) b++;
        let w = 0;
        let m = 0;
        for (let k = a; k <= b; k++) {
          const v = Math.max(0, prof[k]);
          w += v;
          m += v * (-SPAN + k * STEP);
        }
        const run = { a, b, centre: m / (w || 1), width: r * (b - a + 1) * STEP, mean: w / (b - a + 1) };
        // The run the arm was on at the last arc, else the nearest to it.
        const dist = guess >= -SPAN + a * STEP && guess <= -SPAN + b * STEP ? -1 : Math.abs(run.centre - guess);
        if (!pick || dist < pick.dist) pick = { ...run, dist };
        a = b;
      }
      // The arm must be crossed whole, at about its own width.
      if (!pick || pick.a === 0 || pick.b === ARC_N - 1 || pick.width < 18 || pick.width > 110) continue;
      // And stand out from what is either side of it.
      let out = 0;
      let cnt = 0;
      for (const k of [pick.a - 3, pick.a - 2, pick.b + 2, pick.b + 3]) {
        if (k < 0 || k >= ARC_N || prof[k] < 0) continue;
        out += prof[k];
        cnt++;
      }
      if (!cnt) continue;
      const contrast = pick.mean - out / cnt;
      if (contrast < 0.25) continue;
      const ux = hx * Math.cos(pick.centre) - hy * Math.sin(pick.centre);
      const uy = hx * Math.sin(pick.centre) + hy * Math.cos(pick.centre);
      arcs.push({ r, centre: pick.centre, contrast, x: wrist[0] + ux * r * mm, y: wrist[1] + uy * r * mm });
      guess = pick.centre;
    }
    if (import.meta.env.DEV) this.last = { profiles, arcs, ref, hx, hy, mm, wrist };
    if (arcs.length < 2 || arcs[arcs.length - 1].r - arcs[0].r < 40) return null;
    // The arm's line runs through the middles. (Not from the wrist point:
    // the tracker's wrist can sit off the middle of the arm.)
    let sw = 0;
    let mx = 0;
    let my = 0;
    let score = 0;
    for (const c of arcs) {
      sw += c.contrast;
      mx += c.contrast * c.x;
      my += c.contrast * c.y;
      score += c.contrast;
    }
    mx /= sw;
    my /= sw;
    score /= arcs.length;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (const c of arcs) {
      const dx = c.x - mx;
      const dy = c.y - my;
      sxx += c.contrast * dx * dx;
      sxy += c.contrast * dx * dy;
      syy += c.contrast * dy * dy;
    }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    let ex = Math.cos(th);
    let ey = Math.sin(th);
    // Pointing up the arm, away from the hand.
    const far = arcs[arcs.length - 1];
    const near = arcs[0];
    if (ex * (far.x - near.x) + ey * (far.y - near.y) < 0) {
      ex = -ex;
      ey = -ey;
    }
    // A straight arm: the middles lie on the line.
    for (const c of arcs) {
      if (Math.abs((c.x - mx) * ey - (c.y - my) * ex) > 9 * mm) return null;
    }
    const angle = Math.atan2(hx * ey - hy * ex, hx * ex + hy * ey);
    // From the wrist point across to the middle of the arm (mm, picture axes).
    const along = (wrist[0] - mx) * ex + (wrist[1] - my) * ey;
    const shift = [(mx + ex * along - wrist[0]) / mm, (my + ey * along - wrist[1]) / mm];
    return { angle: Math.max(-MAX_BEND, Math.min(MAX_BEND, angle)), score, shift };
  }
}
