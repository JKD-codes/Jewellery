/*
 * Background removal for a piece photographed on a plain background.
 *
 * DEMO VERSION: a colour key that runs in the browser, so this works with
 * no server and no API key. It finds the background colour from the photo's
 * border, floods the background in from the edges, softens the outline and
 * drops stray specks. It is good on a plain, evenly lit card or cloth.
 *
 * In production this step is replaced by an AI cut-out model (BiRefNet,
 * MIT licence) called from the pipeline, which also handles busy
 * backgrounds and white stones on white.
 */

const MAX_SIDE = 1400; // work size
const OUT_SIDE = 800; // saved size

/** Background distance: colour counts more than brightness, so soft shadows on the card are ignored. */
function toYCC(r, g, b) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return [y, 0.564 * (b - y), 0.713 * (r - y)];
}

function median(arr) {
  const a = Float32Array.from(arr).sort();
  return a[a.length >> 1];
}

/**
 * @param {HTMLImageElement|ImageBitmap} img
 * @param {{tol:number, holes:boolean}} opts tol: 8 (gentle) .. 90 (strong)
 * @returns {HTMLCanvasElement} the cut-out, cropped to the piece
 */
export function cutOut(img, { tol = 34, holes = true } = {}) {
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

  // 2. Distance of every pixel from the background colour.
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

  // Connected regions of a mask; calls back with each region's pixel list.
  const label = new Int32Array(N);
  function regions(test, each) {
    label.fill(0);
    let id = 0;
    for (let s = 0; s < N; s++) {
      if (label[s] || !test(s)) continue;
      id++;
      const pix = [];
      label[s] = id;
      stack[0] = s;
      sp = 1;
      while (sp) {
        const p = stack[--sp];
        pix.push(p);
        const x = p % W;
        const nb = [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p >= W ? p - W : -1, p < N - W ? p + W : -1];
        for (const q of nb) {
          if (q >= 0 && !label[q] && test(q)) {
            label[q] = id;
            stack[sp++] = q;
          }
        }
      }
      each(pix);
    }
  }

  // 4. Background seen through gaps inside the piece (a jhumka's open
  //    work, the inside of a necklace's U): same colour, enclosed.
  if (holes) {
    const minHole = N * 0.0002;
    regions(
      (p) => !isBg[p] && dist[p] < tol * 0.8,
      (pix) => {
        if (pix.length >= minHole) for (const p of pix) isBg[p] = 1;
      },
    );
  }

  // 5. Keep the piece, drop specks of dust and noise.
  let largest = 0;
  const parts = [];
  regions(
    (p) => !isBg[p],
    (pix) => {
      parts.push(pix);
      largest = Math.max(largest, pix.length);
    },
  );
  const alpha = new Uint8ClampedArray(N);
  for (const pix of parts) if (pix.length >= largest * 0.01) for (const p of pix) alpha[p] = 255;

  // 6. Soft outline: edge pixels take a partial alpha from how far they are
  //    from the background colour.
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

  // 7. Crop to the piece (with a little margin) and write the result.
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let p = 0, i = 3; p < N; p++, i += 4) {
    px[i] = alpha[p];
    if (alpha[p] > 40) {
      const x = p % W;
      const y = (p - x) / W;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) throw new Error('Nothing found in the photo. Try a lower background removal setting.');
  ctx.putImageData(im, 0, 0);
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.01);
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W - 1, x1 + pad);
  y1 = Math.min(H - 1, y1 + pad);
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const s = Math.min(1, OUT_SIDE / Math.max(cw, ch));
  const out = document.createElement('canvas');
  out.width = Math.round(cw * s);
  out.height = Math.round(ch * s);
  const octx = out.getContext('2d');
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(cv, x0, y0, cw, ch, 0, 0, out.width, out.height);
  return out;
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

/** The cut-out as a compact data URL (WebP where the browser can write it). */
export function toDataURL(canvas) {
  const webp = canvas.toDataURL('image/webp', 0.9);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
}
