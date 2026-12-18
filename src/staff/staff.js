import './staff.css';
import { formatPrice } from '../config.js';
import { loadStaffProducts, saveStaffProducts } from '../catalog.js';
import { cutOut, findHook, toDataURL } from './cutout.js';

const $ = (s) => document.querySelector(s);
const clean = (s) => String(s || '').replace(/[<>&"]/g, '').trim();

const el = {
  files: document.querySelectorAll('[data-file]'),
  edit: $('[data-edit]'),
  details: $('[data-details]'),
  preview: $('[data-preview]'),
  tapNote: $('[data-tap-note]'),
  tol: $('[data-tol]'),
  tolOut: $('[data-tol-out]'),
  holes: $('[data-holes]'),
  size: $('[data-size]'),
  sizeLabel: $('[data-size-label]'),
  sizeOut: $('[data-size-out]'),
  name: $('[data-name]'),
  price: $('[data-price]'),
  desc: $('[data-desc]'),
  live: $('[data-live]'),
  msg: $('[data-msg]'),
  list: $('[data-list]'),
};

const state = { img: null, cut: null, hang: { x: 0.5, y: 0 }, type: 'earring' };
const type = () => document.querySelector('input[name="type"]:checked').value;

const TYPES = {
  earring: { label: 'Length, top of hook to bottom (mm)', size: 34, kind: 'Earrings', category: 'earrings' },
  necklace: { label: 'Width across, side to side (mm)', size: 130, kind: 'Necklace', category: 'necklaces' },
};

/* ---------------------------------------------------------- photo in */

for (const input of el.files) {
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      state.img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      state.img = await new Promise((ok, fail) => {
        const im = new Image();
        im.onload = () => ok(im);
        im.onerror = fail;
        im.src = URL.createObjectURL(file);
      });
    }
    el.edit.hidden = false;
    el.details.hidden = false;
    process();
    el.edit.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function process() {
  if (!state.img) return;
  el.tolOut.textContent = el.tol.value;
  el.msg.textContent = '';
  try {
    state.cut = cutOut(state.img, { tol: +el.tol.value, holes: el.holes.checked });
    state.hang = state.type === 'earring' ? findHook(state.cut) : { x: 0.5, y: 0 };
  } catch (err) {
    state.cut = null;
    el.msg.textContent = err.message;
  }
  draw();
  sizeText();
}

let timer = 0;
el.tol.addEventListener('input', () => {
  el.tolOut.textContent = el.tol.value;
  clearTimeout(timer);
  timer = setTimeout(process, 120);
});
el.holes.addEventListener('change', process);

document.querySelector('[data-types]').addEventListener('change', () => {
  state.type = type();
  const t = TYPES[state.type];
  el.sizeLabel.textContent = t.label;
  el.size.value = t.size;
  el.tapNote.textContent =
    state.type === 'earring' ? 'Tap where the earring hangs from (the hook).' : 'The top edge sits at the base of the neck.';
  process();
});

/* ---------------------------------------------------------- preview */

function draw() {
  const cv = el.preview;
  const cut = state.cut;
  const w = cv.clientWidth || 320;
  const h = Math.round(w * 0.9);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = w * dpr;
  cv.height = h * dpr;
  cv.style.height = `${h}px`;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // Checkerboard: shows what is transparent.
  for (let y = 0; y < h; y += 12) for (let x = 0; x < w; x += 12) {
    ctx.fillStyle = (x / 12 + y / 12) % 2 ? '#e9e4dc' : '#fbf9f6';
    ctx.fillRect(x, y, 12, 12);
  }
  if (!cut) return;
  const s = Math.min((w - 24) / cut.width, (h - 24) / cut.height);
  const dw = cut.width * s;
  const dh = cut.height * s;
  const ox = (w - dw) / 2;
  const oy = (h - dh) / 2;
  ctx.drawImage(cut, ox, oy, dw, dh);
  state.box = { ox, oy, dw, dh };
  // Hang point.
  const hx = ox + state.hang.x * dw;
  const hy = oy + state.hang.y * dh;
  ctx.strokeStyle = '#c0262d';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(hx, hy, 7, 0, Math.PI * 2);
  ctx.moveTo(hx - 12, hy);
  ctx.lineTo(hx + 12, hy);
  ctx.moveTo(hx, hy - 12);
  ctx.lineTo(hx, hy + 12);
  ctx.stroke();
}

el.preview.addEventListener('pointerdown', (e) => {
  if (!state.box || state.type !== 'earring') return;
  const r = el.preview.getBoundingClientRect();
  const { ox, oy, dw, dh } = state.box;
  state.hang = {
    x: Math.min(1, Math.max(0, (e.clientX - r.left - ox) / dw)),
    y: Math.min(1, Math.max(0, (e.clientY - r.top - oy) / dh)),
  };
  draw();
});
window.addEventListener('resize', draw);

/* ---------------------------------------------------------- size */

function dims() {
  const cut = state.cut;
  const v = parseFloat(el.size.value);
  if (!cut || !(v > 0)) return null;
  return state.type === 'earring'
    ? { w: (v * cut.width) / cut.height, h: v }
    : { w: v, h: (v * cut.height) / cut.width };
}

function sizeText() {
  const d = dims();
  el.sizeOut.textContent = d ? `Real size: ${d.w.toFixed(1)} × ${d.h.toFixed(1)} mm` : '';
}
el.size.addEventListener('input', sizeText);

/* ---------------------------------------------------------- make live */

el.live.addEventListener('click', () => {
  const d = dims();
  const name = clean(el.name.value);
  const price = Math.max(0, Math.round(+el.price.value || 0));
  if (!state.cut || !d) {
    el.msg.textContent = 'Add a photo and its size first.';
    return;
  }
  if (!name) {
    el.msg.textContent = 'Give the piece a name.';
    el.name.focus();
    return;
  }
  const t = TYPES[state.type];
  const id = `staff-${Date.now().toString(36)}`;
  const product = {
    id,
    name,
    category: t.category,
    kind: t.kind,
    model: 'photo',
    tryOn: state.type,
    metal: 'yellow22',
    metals: ['yellow22'],
    stone: 'Photographed in store',
    price,
    description: clean(el.desc.value) || `${name}, photographed in our store.`,
    specs: [
      ['Try-on', 'From a photo'],
      ['Size', `${d.w.toFixed(1)} × ${d.h.toFixed(1)} mm`],
    ],
    photo: { src: toDataURL(state.cut), w: +d.w.toFixed(2), h: +d.h.toFixed(2), hang: state.hang },
    status: 'live',
    createdAt: new Date().toISOString(),
  };
  const list = loadStaffProducts();
  list.unshift(product);
  try {
    saveStaffProducts(list);
  } catch {
    el.msg.textContent = 'This browser is out of space for photos. Remove an older piece and try again.';
    return;
  }
  el.msg.innerHTML = `Live. <a href="./#try-on=${id}">Try it on now →</a>`;
  el.name.value = '';
  el.price.value = '';
  el.desc.value = '';
  renderList();
});

/* ---------------------------------------------------------- list */

function renderList() {
  const list = loadStaffProducts();
  el.list.innerHTML = '';
  if (!list.length) {
    el.list.innerHTML = '<li class="list__empty">Nothing yet.</li>';
    return;
  }
  for (const p of list) {
    const li = document.createElement('li');
    const img = document.createElement('img');
    img.src = p.photo.src;
    img.alt = '';
    const info = document.createElement('div');
    const n = document.createElement('b');
    n.textContent = p.name;
    const m = document.createElement('small');
    m.textContent = `${p.kind} · ${formatPrice(p.price)} · ${p.photo.w.toFixed(0)} × ${p.photo.h.toFixed(0)} mm`;
    info.append(n, m);
    const tryA = document.createElement('a');
    tryA.href = `./#try-on=${p.id}`;
    tryA.textContent = 'Try on';
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = 'Remove';
    rm.addEventListener('click', () => {
      saveStaffProducts(loadStaffProducts().filter((x) => x.id !== p.id));
      renderList();
    });
    li.append(img, info, tryA, rm);
    el.list.appendChild(li);
  }
}

renderList();
draw();
