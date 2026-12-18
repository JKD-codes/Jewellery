/*
 * Background removal for pieces photographed on a plain background, and
 * splitting a photographed pair into its left and right piece.
 *
 * DEMO VERSION: a colour key that runs in the browser, so it works with no
 * server and no API key. It finds the background colour from the photo's
 * border, floods the background in from the edges, softens the outline and
 * drops stray specks. Good on a plain, evenly lit card or cloth.
 *
 * In production the background removal is replaced by an AI cut-out model
 * (BiRefNet, MIT licence) called from the pipeline; the pair splitting
 * below stays the same.
 */

const MAX_SIDE = 1600; // working size
const OUT_SIDE = 800; // saved size of each piece

function toYCC(r, g, b) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return [y, 0.564 * (b - y), 0.713 * (r - y)];
}

function median(arr) {
  const a = Float32Array.from(arr).sort();
  return a[a.length >> 1];
}

/**
 * Remove the background.
 * @param {ImageBitmap|HTMLImageElement} img
 * @param {{tol:number, holes:boolean}} opts tol: 8 (gentle) .. 90 (strong)
 * @returns {{canvas: HTMLCanvasElement, alpha: Uint8ClampedArray, W: number, H: number}}
 */
export function removeBackground(img, { tol = 34, holes = true } = {}) {
  const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const W = Math.round(img.width * k);
  const H = Math.round(img.height * k);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, W, H);
  const im = ctx.getImageData(0, 0, W, H);
  const px = im.data;
  const N = W * H;

  // 1. Background colour: the median of a thin band round the border.
  const band = Math.max(2, Math.round(Math.min(W, H) * 0.02));
  const Ys = [];
  const Bs = [];
  const Rs = [];
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      if (x >= band && x < W - band && y >= band && y < H - band) continue;
      const i = (y * W + x) * 4;
      const [Y, Cb, Cr] = toYCC(px[i], px[i + 1], px[i + 2]);
      Ys.push(Y);
      Bs.push(Cb);
      Rs.push(Cr);
    }
  }
  const bg = [median(Ys), median(Bs), median(Rs)];

  // 2. Distance from the background colour. Colour counts more than
  //    brightness, so soft shadows on the card are ignored.
  const dist = new Float32Array(N);
  for (let p = 0, i = 0; p < N; p++, i += 4) {
    const [Y, Cb, Cr] = toYCC(px[i], px[i + 1], px[i + 2]);
    const dy = (Y - bg[0]) * 0.45;
    const db = Cb - bg[1];
    const dr = Cr - bg[2];
    dist[p] = Math.sqrt(dy * dy + db * db + dr * dr);
  }

  // 3. Flood the background in from the edges.
  const isBg = new Uint8Array(N);
  const stack = new Int32Array(N);
  let sp = 0;
  const seed = (p) => {
    if (!isBg[p] && dist[p] < tol) {
      isBg[p] = 1;
      stack[sp++] = p;
    }
  };
  for (let x = 0; x < W; x++) {
    seed(x);
    seed((H - 1) * W + x);
  }
  for (let y = 0; y < H; y++) {
    seed(y * W);
    seed(y * W + W - 1);
  }
  while (sp) {
    const p = stack[--sp];
    const x = p % W;
    if (x > 0) seed(p - 1);
    if (x < W - 1) seed(p + 1);
    if (p >= W) seed(p - W);
    if (p < N - W) seed(p + W);
  }

  // Connected regions of a mask; calls back with each region's size and pixels.
  const label = new Int32Array(N);
  const buf = new Int32Array(N);
  function regions(test, each) {
    label.fill(0);
    let id = 0;
    for (let s = 0; s < N; s++) {
      if (label[s] || !test(s)) continue;
      id++;
      let n = 0;
      label[s] = id;
      stack[0] = s;
      sp = 1;
      while (sp) {
        const p = stack[--sp];
        buf[n++] = p;
        const x = p % W;
        if (x > 0 && !label[p - 1] && test(p - 1)) (label[p - 1] = id), (stack[sp++] = p - 1);
        if (x < W - 1 && !label[p + 1] && test(p + 1)) (label[p + 1] = id), (stack[sp++] = p + 1);
        if (p >= W && !label[p - W] && test(p - W)) (label[p - W] = id), (stack[sp++] = p - W);
        if (p < N - W && !label[p + W] && test(p + W)) (label[p + W] = id), (stack[sp++] = p + W);
      }
      each(buf.subarray(0, n));
    }
  }

  // 4. Background showing through gaps inside the piece.
  if (holes) {
    const minHole = N * 0.0002;
    regions(
      (p) => !isBg[p] && dist[p] < tol * 0.8,
      (pix) => {
        if (pix.length >= minHole) for (const p of pix) isBg[p] = 1;
      },
    );
  }

  // 5. Keep the pieces, drop dust and noise (anything under 1% of the
  //    biggest part; a pair's two pieces are both kept).
  const sizes = [];
  regions(
    (p) => !isBg[p],
    (pix) => sizes.push(pix.length),
  );
  const keepFrom = Math.max(...sizes, 0) * 0.01;
  const alpha = new Uint8ClampedArray(N);
  regions(
    (p) => !isBg[p],
    (pix) => {
      if (pix.length >= keepFrom) for (const p of pix) alpha[p] = 255;
    },
  );

  // 6. Soft outline from how far edge pixels are from the background colour.
  const lo = tol * 0.55;
  const hi = tol * 1.6;
  for (let p = 0; p < N; p++) {
    if (!alpha[p]) continue;
    const x = p % W;
    const edge =
      (x > 0 && !alpha[p - 1]) || (x < W - 1 && !alpha[p + 1]) || (p >= W && !alpha[p - W]) || (p < N - W && !alpha[p + W]);
    if (edge) {
      const t = Math.min(1, Math.max(0, (dist[p] - lo) / (hi - lo)));
      alpha[p] = Math.round(255 * Math.max(0.35, t * t * (3 - 2 * t)));
    }
  }
  for (let p = 0, i = 3; p < N; p++, i += 4) px[i] = alpha[p];
  ctx.putImageData(im, 0, 0);
  return { canvas: cv, alpha, W, H };
}

/** Bounding box of the opaque pixels between columns x0..x1. */
function bbox(alpha, W, H, x0 = 0, x1 = W - 1) {
  let l = W;
  let r = -1;
  let t = H;
  let b = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = x0; x <= x1; x++) {
      if (alpha[row + x] > 40) {
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        if (y > b) b = y;
      }
    }
  }
  return r < 0 ? null : { l, r, t, b, area: (r - l + 1) * (b - t + 1) };
}

/**
 * Where a photographed pair divides: the widest empty gap between them,
 * or failing that the emptiest column near the middle.
 */
function splitColumn(alpha, W, H, box) {
  const n = box.r - box.l + 1;
  const count = new Int32Array(n);
  for (let y = box.t; y <= box.b; y++) {
    const row = y * W;
    for (let x = box.l; x <= box.r; x++) if (alpha[row + x] > 40) count[x - box.l]++;
  }
  const from = Math.round(n * 0.2);
  const to = Math.round(n * 0.8);
  let best = null;
  for (let i = from; i < to; i++) {
    if (count[i]) continue;
    let j = i;
    while (j < to && !count[j]) j++;
    if (!best || j - i > best.len) best = { at: Math.round((i + j) / 2), len: j - i };
    i = j;
  }
  if (best) return box.l + best.at;
  let min = Infinity;
  let at = Math.round(n / 2);
  for (let i = Math.round(n * 0.35); i < Math.round(n * 0.65); i++) {
    if (count[i] < min) {
      min = count[i];
      at = i;
    }
  }
  return box.l + at;
}

/** Crop one piece, shrink it to the saved size, and turn it if asked. */
function crop(src, box, W, H, { landscape }) {
  const pad = Math.round(Math.max(box.r - box.l, box.b - box.t) * 0.01);
  const x0 = Math.max(0, box.l - pad);
  const y0 = Math.max(0, box.t - pad);
  const cw = Math.min(W - 1, box.r + pad) - x0 + 1;
  const ch = Math.min(H - 1, box.b + pad) - y0 + 1;
  const turn = landscape && ch > cw;
  const s = Math.min(1, OUT_SIDE / Math.max(cw, ch));
  const out = document.createElement('canvas');
  out.width = Math.round((turn ? ch : cw) * s);
  out.height = Math.round((turn ? cw : ch) * s);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (turn) {
    ctx.translate(out.width, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.drawImage(src, x0, y0, cw, ch, 0, 0, Math.round(cw * s), Math.round(ch * s));
  // pxW/pxH: the piece's size in working pixels, so a pair shares one scale.
  return { canvas: out, pxW: turn ? ch : cw, pxH: turn ? cw : ch };
}

/**
 * The piece, or the two pieces of a pair (left first, as photographed).
 * @param {{canvas, alpha, W, H}} cut from removeBackground
 * @param {{pair: boolean, landscape: boolean}} opts landscape: turn each
 *   piece to lie wider than tall (a bangle's band)
 */
export function findPieces(cut, { pair = false, landscape = false } = {}) {
  const { canvas, alpha, W, H } = cut;
  const all = bbox(alpha, W, H);
  if (!all) throw new Error('Nothing found in the photo. Try less background removal.');
  if (!pair) return [crop(canvas, all, W, H, { landscape })];

  const at = splitColumn(alpha, W, H, all);
  const left = bbox(alpha, W, H, all.l, at - 1);
  const right = bbox(alpha, W, H, at, all.r);
  const small = (a, b) => !a || !b || Math.min(a.area, b.area) < Math.max(a.area, b.area) * 0.25;
  if (small(left, right)) {
    throw new Error('Could not find two pieces. Lay the pair side by side with a small gap, or switch to Single.');
  }
  return [crop(canvas, left, W, H, { landscape }), crop(canvas, right, W, H, { landscape })];
}

/** Where an earring hangs from: the middle of its topmost part. */
export function findHook(canvas) {
  const { width: W, height: H } = canvas;
  const a = canvas.getContext('2d').getImageData(0, 0, W, H).data;
  let top = -1;
  for (let y = 0; y < H && top < 0; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (a[(y * W + x) * 4 + 3] > 128) n++;
    if (n >= 2) top = y;
  }
  if (top < 0) return { x: 0.5, y: 0 };
  const rows = Math.max(2, Math.round(H * 0.02));
  let sx = 0;
  let n = 0;
  for (let y = top; y < Math.min(H, top + rows); y++) {
    for (let x = 0; x < W; x++) {
      if (a[(y * W + x) * 4 + 3] > 128) {
        sx += x;
        n++;
      }
    }
  }
  return { x: n ? sx / n / W : 0.5, y: top / H };
}

/** A piece as a compact data URL (WebP where the browser can write it). */
export function toDataURL(canvas) {
  const webp = canvas.toDataURL('image/webp', 0.9);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
}
