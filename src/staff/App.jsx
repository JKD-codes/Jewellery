import { useEffect, useMemo, useRef, useState } from 'react';
import { BRAND, formatPrice } from '../config.js';
import { loadStaffProducts, photoThumb, saveStaffProducts } from '../catalog.js';
import { findHook, findPieces, removeBackground, toDataURL } from './cutout.js';

/* ------------------------------------------------------------ piece types */

const TYPES = {
  earring: {
    label: 'Earrings',
    category: 'earrings',
    kind: { single: 'Earrings', pair: 'Earrings' },
    pairable: true,
    hook: true,
    landscape: false,
    measure: 'h',
    sizeLabel: { single: 'Length, hook to bottom', pair: 'Length of one earring, hook to bottom' },
    defaultSize: 34,
    guide: {
      single: ['One earring, lying flat, hook at the top.', 'The other ear will wear its mirror image.'],
      pair: ['Both earrings side by side, hooks at the top, a finger’s width apart.', 'The left one in the photo shows on the left of the screen.'],
    },
  },
  necklace: {
    label: 'Necklace',
    category: 'necklaces',
    kind: { single: 'Necklace', pair: 'Necklace' },
    pairable: false,
    hook: false,
    landscape: false,
    measure: 'w',
    sizeLabel: { single: 'Width across, side to side' },
    defaultSize: 130,
    guide: { single: ['Lay it flat in a U shape, clasp at the top.', 'The top edge sits at the base of the neck.'] },
  },
  bangle: {
    label: 'Bangles',
    category: 'bangles',
    kind: { single: 'Bangle', pair: 'Bangles' },
    pairable: true,
    hook: false,
    landscape: true,
    measure: 'w',
    sizeLabel: { single: 'Outer diameter', pair: 'Outer diameter of one bangle' },
    defaultSize: 68,
    guide: {
      single: ['Stand the bangle on its edge and photograph its side, so the band shows as a strip, not a ring.'],
      pair: [
        'Both bangles on their edges, side by side, a finger’s width apart, band facing the camera.',
        'The left one in the photo goes on the wrist on the left of the screen.',
      ],
    },
  },
};

const ICONS = {
  earring: (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path d="M24 5a4 4 0 0 1 4 4c0 2-2 3-4 4" />
      <circle cx="24" cy="17" r="3.5" />
      <path d="M24 20.5V24M15 38c0-8 4-14 9-14s9 6 9 14z" />
      <path d="M15 38h18M18 38v3M24 38v4M30 38v3" />
    </svg>
  ),
  necklace: (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path d="M9 7c0 14 6 22 15 22S39 21 39 7" />
      <path d="M24 29v3" />
      <path d="M24 32c4 3 5 6 0 11-5-5-4-8 0-11z" />
    </svg>
  ),
  bangle: (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <ellipse cx="24" cy="24" rx="16" ry="16" />
      <ellipse cx="24" cy="24" rx="11.5" ry="11.5" />
      <circle cx="24" cy="8" r="1.4" />
      <circle cx="40" cy="24" r="1.4" />
      <circle cx="24" cy="40" r="1.4" />
      <circle cx="8" cy="24" r="1.4" />
    </svg>
  ),
  ring: (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="29" r="12" />
      <path d="M18 14l6-6 6 6-6 5z" />
    </svg>
  ),
  camera: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  ),
  upload: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M5 19h14" />
    </svg>
  ),
  swap: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 7h12l-3-3M17 17H5l3 3" />
    </svg>
  ),
};

const clean = (s) =>
  String(s || '')
    .replace(/&/g, 'and')
    .replace(/[<>"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const mm = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));

/* ------------------------------------------------------------ a piece's preview */

function PiecePreview({ piece, hang, onHang, label, note }) {
  const ref = useRef(null);
  const box = useRef(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const draw = () => {
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      const ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const step = 10;
      for (let y = 0; y < h; y += step)
        for (let x = 0; x < w; x += step) {
          ctx.fillStyle = (x / step + y / step) % 2 ? '#efe8dd' : '#faf7f2';
          ctx.fillRect(x, y, step, step);
        }
      const c = piece.canvas;
      const s = Math.min((w - 28) / c.width, (h - 28) / c.height);
      const dw = c.width * s;
      const dh = c.height * s;
      const ox = (w - dw) / 2;
      const oy = (h - dh) / 2;
      ctx.drawImage(c, ox, oy, dw, dh);
      box.current = { ox, oy, dw, dh };
      if (hang) {
        const hx = ox + hang.x * dw;
        const hy = oy + hang.y * dh;
        ctx.strokeStyle = '#a8322f';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(hx, hy, 7, 0, Math.PI * 2);
        ctx.moveTo(hx - 13, hy);
        ctx.lineTo(hx + 13, hy);
        ctx.moveTo(hx, hy - 13);
        ctx.lineTo(hx, hy + 13);
        ctx.stroke();
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [piece, hang]);

  const tap = (e) => {
    if (!onHang || !box.current) return;
    const r = ref.current.getBoundingClientRect();
    const { ox, oy, dw, dh } = box.current;
    onHang({
      x: Math.min(1, Math.max(0, (e.clientX - r.left - ox) / dw)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top - oy) / dh)),
    });
  };

  return (
    <figure className="st-piece">
      {label && <figcaption className="st-piece__label">{label}</figcaption>}
      <canvas ref={ref} className={onHang ? 'is-tappable' : ''} onPointerDown={tap} />
      {note && <p className="st-piece__note">{note}</p>}
    </figure>
  );
}

/* ------------------------------------------------------------ the page */

function Step({ n, title, children, aside }) {
  return (
    <section className="st-step">
      <header className="st-step__head">
        <span className="st-step__n">{String(n).padStart(2, '0')}</span>
        <h2>{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

export default function App() {
  const [type, setType] = useState('earring');
  const [count, setCount] = useState('single');
  const [image, setImage] = useState(null);
  const [tolInput, setTolInput] = useState(34);
  const [tol, setTol] = useState(34);
  const [holes, setHoles] = useState(true);
  const [cut, setCut] = useState(null);
  const [busy, setBusy] = useState(false);
  const [swapped, setSwapped] = useState(false);
  const [hangs, setHangs] = useState({});
  const [size, setSize] = useState(TYPES.earring.defaultSize);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [desc, setDesc] = useState('');
  const [msg, setMsg] = useState(null);
  const [list, setList] = useState(loadStaffProducts);

  const t = TYPES[type];
  const isPair = t.pairable && count === 'pair';
  const mode = isPair ? 'pair' : 'single';

  const chooseType = (k) => {
    setType(k);
    setSize(TYPES[k].defaultSize);
    if (!TYPES[k].pairable) setCount('single');
  };

  // Background removal: the slow step, so it waits for the slider to settle.
  useEffect(() => {
    const id = setTimeout(() => setTol(tolInput), 160);
    return () => clearTimeout(id);
  }, [tolInput]);

  useEffect(() => {
    if (!image) return;
    setBusy(true);
    const id = setTimeout(() => {
      setCut(removeBackground(image, { tol, holes }));
      setBusy(false);
    }, 30);
    return () => clearTimeout(id);
  }, [image, tol, holes]);

  // The piece, or the pair split into left and right.
  const found = useMemo(() => {
    if (!cut) return null;
    try {
      const pieces = findPieces(cut, { pair: isPair, landscape: t.landscape });
      return { pieces: pieces.map((p) => ({ ...p, hang: t.hook ? findHook(p.canvas) : null })) };
    } catch (err) {
      return { error: err.message };
    }
  }, [cut, isPair, t.landscape, t.hook]);

  useEffect(() => {
    setHangs({});
    setSwapped(false);
  }, [found]);

  const pieces = useMemo(() => {
    if (!found?.pieces) return [];
    const ps = found.pieces.map((p, i) => ({ ...p, hang: hangs[i] ?? p.hang, index: i }));
    return swapped && ps.length === 2 ? [ps[1], ps[0]] : ps;
  }, [found, hangs, swapped]);

  // Real size: the size typed in is the first piece's; a pair shares its scale.
  const dims = useMemo(() => {
    const v = parseFloat(size);
    if (!pieces.length || !(v > 0)) return null;
    const ref = pieces[0];
    const k = v / (t.measure === 'h' ? ref.pxH : ref.pxW);
    return pieces.map((p) => ({ w: p.pxW * k, h: p.pxH * k }));
  }, [pieces, size, t.measure]);

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMsg(null);
    try {
      setImage(await createImageBitmap(file, { imageOrientation: 'from-image' }));
    } catch {
      const im = new Image();
      im.src = URL.createObjectURL(file);
      await im.decode();
      setImage(im);
    }
  };

  const makeLive = () => {
    if (!pieces.length || !dims) return setMsg({ kind: 'error', text: 'Add a photo and its size first.' });
    const nm = clean(name);
    if (!nm) return setMsg({ kind: 'error', text: 'Give the piece a name.' });
    const part = (p, d) => ({
      src: toDataURL(p.canvas),
      w: +d.w.toFixed(2),
      h: +d.h.toFixed(2),
      ...(p.hang ? { hang: p.hang } : type === 'necklace' ? { hang: { x: 0.5, y: 0 } } : {}),
    });
    const photo = isPair ? { pair: true, left: part(pieces[0], dims[0]), right: part(pieces[1], dims[1]) } : part(pieces[0], dims[0]);
    const id = `staff-${Date.now().toString(36)}`;
    const product = {
      id,
      name: nm,
      category: t.category,
      kind: t.kind[mode],
      model: 'photo',
      tryOn: type,
      metal: 'yellow22',
      metals: ['yellow22'],
      stone: isPair ? 'Pair · photographed in store' : 'Photographed in store',
      price: Math.max(0, Math.round(+price || 0)),
      description: clean(desc) || `${nm}, photographed in our store.`,
      specs: [
        ['Try-on', 'From a photo'],
        ['Pieces', isPair ? 'Pair: left and right' : 'Single'],
        ['Size', `${mm(dims[0].w)} × ${mm(dims[0].h)} mm`],
      ],
      photo,
      status: 'live',
      createdAt: new Date().toISOString(),
    };
    const next = [product, ...loadStaffProducts()];
    try {
      saveStaffProducts(next);
    } catch {
      return setMsg({ kind: 'error', text: 'This browser is out of space for photos. Remove an older piece and try again.' });
    }
    setList(next);
    setMsg({ kind: 'ok', text: `${nm} is live.`, id });
    setName('');
    setPrice('');
    setDesc('');
  };

  const remove = (id) => {
    const next = loadStaffProducts().filter((p) => p.id !== id);
    saveStaffProducts(next);
    setList(next);
  };

  const sideLabel = (i) => (isPair ? (i === 0 ? 'Left' : 'Right') : null);
  const sideNote = (i) =>
    isPair ? `Shows on the ${i === 0 ? 'left' : 'right'} of the screen` : type === 'earring' ? 'Other ear: mirror image' : null;

  return (
    <div className="st">
      <header className="st-bar">
        <div className="container st-bar__in">
          <a className="logo logo--light" href="./" aria-label={`${BRAND.name} shop`}>
            <svg className="logo__mark" viewBox="0 0 32 32" aria-hidden="true">
              <path d="M9 6h14l6 7-13 14L3 13z" />
              <path d="M3 13h26M9 6l4 7 3-7 3 7 4-7M13 13l3 14 3-14" />
            </svg>
            <span className="logo__word">{BRAND.name}</span>
          </a>
          <span className="st-bar__tag">Staff studio</span>
          <a className="st-bar__link" href="./#collection">
            View shop →
          </a>
        </div>
      </header>

      <div className="container st-intro">
        <p className="eyebrow">Catalogue</p>
        <h1 className="st-title">
          Add a piece, <em>try it on</em>
        </h1>
        <p className="st-lead">Photograph a piece, check the cut-out, and make it live with virtual try-on. No 3D modelling.</p>
      </div>

      <main className="container st-grid">
        <div className="st-col">
          <Step n={1} title="What are you adding?">
            <div className="st-types" role="radiogroup" aria-label="Type of piece">
              {Object.entries(TYPES).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={type === k}
                  className="st-type"
                  onClick={() => chooseType(k)}
                >
                  {ICONS[k]}
                  <span>{v.label}</span>
                </button>
              ))}
              <button type="button" className="st-type" disabled aria-disabled="true">
                {ICONS.ring}
                <span>Rings</span>
                <small>Soon</small>
              </button>
            </div>

            <div className="st-count">
              <span className="st-count__label">The photo shows</span>
              <div className="st-seg" role="radiogroup" aria-label="Single piece or pair">
                {['single', 'pair'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={mode === c}
                    disabled={c === 'pair' && !t.pairable}
                    onClick={() => setCount(c)}
                  >
                    {c === 'single' ? 'Single piece' : 'Pair'}
                  </button>
                ))}
              </div>
              {!t.pairable && <p className="st-hint">A necklace is one piece.</p>}
            </div>
          </Step>

          <Step n={2} title="Photograph it">
            <div className="st-drop">
              <ul className="st-guide">
                {t.guide[mode].map((g) => (
                  <li key={g}>{g}</li>
                ))}
                <li>Plain, even background. Dark cloth for pearls and white stones.</li>
              </ul>
              <div className="st-drop__actions">
                <label className="btn btn--gold btn--sm">
                  {ICONS.camera}
                  Take photo
                  <input type="file" accept="image/*" capture="environment" onChange={onFile} hidden />
                </label>
                <label className="btn btn--ghost btn--sm">
                  {ICONS.upload}
                  Upload
                  <input type="file" accept="image/*" onChange={onFile} hidden />
                </label>
              </div>
            </div>
          </Step>

          <Step
            n={3}
            title="Check the cut-out"
            aside={
              isPair && pieces.length === 2 ? (
                <button type="button" className="btn btn--ghost btn--sm st-swap" onClick={() => setSwapped((s) => !s)}>
                  {ICONS.swap}
                  Swap left / right
                </button>
              ) : null
            }
          >
            {!image && <p className="st-empty">Your cut-out appears here once you add a photo.</p>}
            {image && (
              <>
                <div className={`st-pieces ${pieces.length === 2 ? 'is-pair' : ''} ${busy ? 'is-busy' : ''}`}>
                  {found?.error && <p className="st-alert">{found.error}</p>}
                  {pieces.map((p, i) => (
                    <PiecePreview
                      key={`${p.index}-${swapped}`}
                      piece={p}
                      hang={p.hang}
                      label={sideLabel(i)}
                      note={sideNote(i)}
                      onHang={t.hook ? (h) => setHangs((s) => ({ ...s, [p.index]: h })) : null}
                    />
                  ))}
                </div>
                {t.hook && pieces.length > 0 && <p className="st-hint">Tap a picture to move its hang point (the red cross) onto the hook.</p>}
                <div className="st-controls">
                  <div className="field st-range">
                    <label htmlFor="tol">
                      Background removal <output>{tolInput}</output>
                    </label>
                    <input id="tol" type="range" min="8" max="90" value={tolInput} onChange={(e) => setTolInput(+e.target.value)} />
                  </div>
                  <label className="st-check">
                    <input type="checkbox" checked={holes} onChange={(e) => setHoles(e.target.checked)} />
                    Remove background showing through gaps in the piece
                  </label>
                </div>
              </>
            )}
          </Step>
        </div>

        <aside className="st-col st-col--side">
          <Step n={4} title="Size and details">
            <div className="st-form">
              <div className="field">
                <label htmlFor="size">{t.sizeLabel[mode]} (mm)</label>
                <input id="size" type="number" inputMode="decimal" min="3" max="400" step="0.5" value={size} onChange={(e) => setSize(e.target.value)} />
              </div>
              {dims && (
                <div className="st-sizes">
                  {dims.map((d, i) => (
                    <span key={i} className="st-size">
                      {isPair && <b>{i === 0 ? 'L' : 'R'}</b>}
                      {mm(d.w)} × {mm(d.h)} mm
                    </span>
                  ))}
                </div>
              )}
              <div className="field">
                <label htmlFor="name">Name</label>
                <input id="name" type="text" maxLength={60} placeholder="Kemp Jhumka, Small" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="price">Price (₹)</label>
                <input id="price" type="number" inputMode="numeric" min="0" step="1" placeholder="48500" value={price} onChange={(e) => setPrice(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="desc">Description (optional)</label>
                <textarea id="desc" rows={2} maxLength={240} value={desc} onChange={(e) => setDesc(e.target.value)} />
              </div>
              <button type="button" className="btn btn--gold st-live" onClick={makeLive} disabled={!pieces.length || busy}>
                Make live
              </button>
              {msg && (
                <p className={`st-msg st-msg--${msg.kind}`} role="status">
                  {msg.text}{' '}
                  {msg.id && <a href={`./#try-on=${msg.id}`}>Try it on now →</a>}
                </p>
              )}
            </div>
          </Step>
        </aside>
      </main>

      <section className="container st-live-list">
        <div className="st-live-list__head">
          <p className="eyebrow">Live from this device</p>
          <span className="st-count-badge">{list.length}</span>
        </div>
        {list.length === 0 ? (
          <p className="st-empty">Nothing added yet.</p>
        ) : (
          <ul className="st-items">
            {list.map((p) => (
              <li key={p.id} className="st-item">
                <span className="st-item__img">
                  <img src={photoThumb(p.photo)} alt="" />
                </span>
                <span className="st-item__body">
                  <span className="st-item__kind">
                    {p.kind}
                    {p.photo.pair ? ' · Pair' : ''}
                  </span>
                  <b>{p.name}</b>
                  <span className="st-item__meta">{formatPrice(p.price)}</span>
                </span>
                <span className="st-item__actions">
                  <a className="btn btn--ghost btn--sm" href={`./#try-on=${p.id}`}>
                    Try on
                  </a>
                  <button type="button" className="st-link" onClick={() => remove(p.id)}>
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="st-note">
          Demo storage: pieces are saved in this browser only. In the full version they go to the shop’s database and show on every device.
        </p>
      </section>
    </div>
  );
}
