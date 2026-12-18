import './styles.css';
import { BRAND, CATEGORIES, formatPrice, whatsappLink } from './config.js';
import { getProducts, photoThumb } from './catalog.js';
import { METALS } from './three/materials.js';
import { ProductScene, ViewManager, Viewer, renderThumbnails } from './three/stage.js';
import { requestMotionAccess } from './tryon/gravity.js';

const PRODUCTS = getProducts();
const isPhoto = (p) => p.model === 'photo';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const byId = (id) => PRODUCTS.find((p) => p.id === id);

const ICONS = {
  hand: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 26V11a2.5 2.5 0 0 1 5 0v12M22 22V8a2.5 2.5 0 0 1 5 0v14M27 22V10a2.5 2.5 0 0 1 5 0v14M32 24v-8a2.5 2.5 0 0 1 5 0v13c0 8-5 14-13 14-5 0-8-2-11-6l-5-8a2.6 2.6 0 0 1 4.3-2.9L17 30"/></svg>',
  face: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M24 5c-8 0-13 6-13 15 0 10 6 19 13 19s13-9 13-19c0-9-5-15-13-15Z"/><path d="M11 21c-2 0-3 2-2.5 4s2 3.5 3.5 3.5M37 21c2 0 3 2 2.5 4S38 28.5 36.5 28.5"/><circle cx="10.5" cy="33" r="1.6"/><circle cx="37.5" cy="33" r="1.6"/></svg>',
  body: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="24" cy="13" r="7"/><path d="M19 20v5M29 20v5M6 44c1-10 6-15 18-15s17 5 18 15"/><path d="M17 27c2 6 4 9 7 9s5-3 7-9"/></svg>',
  tryon:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3.2"/></svg>',
  spin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.6 17C4.3 16.3 2 14.8 2 13c0-2.5 4.5-4.5 10-4.5S22 10.5 22 13c0 1.9-2.8 3.6-6.8 4.2"/><path d="m12.6 15.2 2.6 2-2.6 2.2"/></svg>',
};

/* ─────────────────────────────────────────── brand & static content */

$$('[data-brand]').forEach((el) => (el.textContent = BRAND[el.dataset.brand] ?? el.textContent));
$$('[data-year]').forEach((el) => (el.textContent = new Date().getFullYear()));
$$('[data-icon]').forEach((el) => (el.innerHTML = ICONS[el.dataset.icon] || ''));
$('[data-address]').innerHTML = BRAND.addressLines.join('<br>');
$('[data-hours]').innerHTML = BRAND.hours.join('<br>');
const phone = $('[data-phone]');
phone.textContent = BRAND.phone;
phone.href = `tel:${BRAND.phone.replace(/[^+\d]/g, '')}`;
$('[data-maps]').href = BRAND.mapsUrl;
$('[data-instagram]').href = BRAND.instagram;
$('[data-whatsapp]').href = whatsappLink(`Hello ${BRAND.name}, I have a question.`);
const email = $('[data-email]');
email.textContent = BRAND.email;
email.href = `mailto:${BRAND.email}`;

/* ─────────────────────────────────────────── navigation */

const nav = $('[data-nav]');
const hero = $('.hero');
const onScroll = () => {
  const solid = window.scrollY > hero.offsetHeight - 90;
  nav.classList.toggle('is-solid', solid);
  // Over the hero the bar is clear at the top, frosted once the page moves
  // (on phones the hero is tall and its text would run under the logo).
  nav.classList.toggle('is-scrolled', !solid && window.scrollY > 8);
};
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

const toggle = $('[data-menu-toggle]');
const setMenu = (open) => {
  nav.classList.toggle('is-open', open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
};
toggle.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
// Any choice in the menu (links and the try-on button) closes it, as does a
// tap elsewhere or Escape.
$('[data-menu]').addEventListener('click', (e) => {
  if (e.target.closest('a, button')) setMenu(false);
});
document.addEventListener('click', (e) => {
  if (nav.classList.contains('is-open') && !nav.contains(e.target)) setMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && nav.classList.contains('is-open')) {
    setMenu(false);
    toggle.focus();
  }
});

/* ─────────────────────────────────────────── cards */

const grid = $('[data-grid]');
grid.innerHTML = PRODUCTS.map(
  (p, i) => `
  <article class="card reveal" style="--d:${(i % 3) * 0.08}s" data-id="${p.id}" data-category="${p.category}">
    <button class="card__stage" type="button" data-open="${p.id}" aria-label="View the ${p.name} in 360°">
      <span class="card__badge">${isPhoto(p) ? 'Photo try-on' : 'Try-on'}</span>
      ${isPhoto(p) ? '' : `<span class="card__360" aria-hidden="true">${ICONS.spin}360°</span>`}
    </button>
    <div class="card__body">
      <p class="card__kind">${p.kind}</p>
      <h3 class="card__name">${p.name}</h3>
      <p class="card__meta">${METALS[p.metal].label} · ${p.stone}</p>
      <div class="card__foot">
        <span class="card__price">${formatPrice(p.price)}</span>
        <button class="card__try" type="button" data-tryon="${p.id}">${ICONS.tryon}Try on</button>
      </div>
    </div>
  </article>`,
).join('');

const filters = $('[data-filters]');
filters.innerHTML = CATEGORIES.map(
  (c, i) => `<button class="chip" type="button" data-filter="${c.id}" aria-pressed="${i === 0}">${c.label}</button>`,
).join('');
filters.addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  const id = b.dataset.filter;
  $$('[data-filter]', filters).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  $$('.card', grid).forEach((card) => {
    card.hidden = id !== 'all' && card.dataset.category !== id;
  });
});

const select = $('[data-piece-select]');
PRODUCTS.forEach((p) => select.insertAdjacentHTML('beforeend', `<option>${p.name}</option>`));

/* ─────────────────────────────────────────── reveal on scroll */

const io = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      }
    }
  },
  { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
);
$$('.reveal').forEach((el) => io.observe(el));

/* ─────────────────────────────────────────── 3D views */

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

let views = null;
const heroSpec = PRODUCTS[0];
$('[data-hero-name]').textContent = heroSpec.name;
$('[data-hero-meta]').textContent = `${heroSpec.stone.split(' round')[0]} · ${METALS[heroSpec.metal].label}`;
$('[data-hero-try]').addEventListener('click', () => openTryOn(heroSpec.id));
$('[data-hero-360]').dataset.open = heroSpec.id;

if (webglAvailable()) {
  views = new ViewManager($('#gl'));
  views.add($('[data-hero-stage]'), new ProductScene(heroSpec, { fov: 22, env: 'dark' }), { interactive: true });
  const mirrorSpec = byId('mandir-jhumkas') || PRODUCTS[1];
  views.add($('[data-mirror-stage]'), new ProductScene(mirrorSpec, { env: 'dark' }));
  $$('.card').forEach((card) => views.add($('.card__stage', card), new ProductScene(byId(card.dataset.id))));
} else {
  $$('.card__stage, [data-hero-stage]').forEach((el) =>
    el.insertAdjacentHTML('beforeend', '<span class="webgl-fallback">3D needs a browser with WebGL 2.</span>'),
  );
}

/* ─────────────────────────────────────────── product modal */

const modal = $('[data-pmodal]');
let viewer = null;
let current = null;

function openProduct(id) {
  const p = byId(id);
  if (!p) return;
  current = { spec: p, metal: p.metal };
  $('[data-pm-kind]').textContent = p.kind;
  $('[data-pm-name]').textContent = p.name;
  $('[data-pm-price]').textContent = formatPrice(p.price);
  $('[data-pm-desc]').textContent = p.description;
  $('[data-pm-specs]').innerHTML = p.specs.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  const sw = $('[data-pm-metals]');
  sw.innerHTML = p.metals
    .map(
      (m) =>
        `<button class="swatch" type="button" data-metal="${m}" aria-pressed="${m === p.metal}" aria-label="${METALS[m].label}" title="${METALS[m].label}"><span style="background:${METALS[m].swatch}"></span></button>`,
    )
    .join('');
  updateMetal(p.metal);
  modal.showModal();
  if (views) {
    viewer ??= new Viewer($('[data-pm-stage]'), {
      play: $('[data-v360-play]'),
      angle: $('[data-v360-angle]'),
      deg: $('[data-v360-deg]'),
      views: $('[data-v360-views]'),
      top: $('.v360-badge'),
      bottom: $('.v360'),
    });
    viewer.show(p, p.metal);
  }
}

function updateMetal(key) {
  current.metal = key;
  $('[data-pm-metal-name]').textContent = METALS[key].label;
  $$('[data-metal]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.metal === key)));
  viewer?.setMetal(key);
  const p = current.spec;
  $('[data-pm-enquire]').href = whatsappLink(
    `Hello ${BRAND.name}, I'm interested in the ${p.name} in ${METALS[key].label} (${formatPrice(p.price)}). Is it available?`,
  );
}

$('[data-pm-metals]').addEventListener('click', (e) => {
  const b = e.target.closest('[data-metal]');
  if (b) updateMetal(b.dataset.metal);
});
$('[data-pm-close]').addEventListener('click', () => modal.close());
modal.addEventListener('click', (e) => {
  if (e.target === modal) modal.close();
});
// 'close' fires a moment later: the modal may already be open again.
modal.addEventListener('close', () => {
  if (!modal.open) viewer?.stop();
});
$('[data-pm-try]').addEventListener('click', () => openTryOn(current.spec.id));

/* ─────────────────────────────────────────── try-on studio (lazy) */

let studioPromise = null;
let thumbs = null;

function openTryOn(id) {
  // Must run inside the tap (iOS asks before sharing the phone's tilt).
  requestMotionAccess();
  if (modal.open) modal.close();
  studioPromise ??= import('./tryon/studio.js').then(({ TryOnStudio }) => {
    const studio = new TryOnStudio($('[data-studio]'), PRODUCTS);
    studio.onClose = () => {
      if (views) views.paused = false;
    };
    return studio;
  });
  studioPromise
    .then((studio) => {
      if (views) views.paused = true;
      studio.open(id);
      if (!thumbs && views) {
        setTimeout(() => {
          // Photo pieces already are pictures; only modelled ones are rendered.
          thumbs = renderThumbnails(PRODUCTS.filter((p) => !isPhoto(p)));
          for (const p of PRODUCTS) if (isPhoto(p)) thumbs[p.id] = photoThumb(p.photo);
          studio.setThumbnails(thumbs);
        }, 60);
      }
    })
    .catch((err) => {
      console.error(err);
      studioPromise = null;
      alert('The try-on studio could not be loaded. Please check your connection and try again.');
    });
}

document.addEventListener('click', (e) => {
  const tryBtn = e.target.closest('[data-tryon]');
  if (tryBtn) {
    e.preventDefault();
    openTryOn(tryBtn.dataset.tryon || undefined);
    return;
  }
  const openBtn = e.target.closest('[data-open]');
  if (openBtn) openProduct(openBtn.dataset.open);
});

// Deep links: #try-on=<product-id> opens the studio directly.
const deep = location.hash.match(/^#try-on=([\w-]+)/);
if (deep && byId(deep[1])) openTryOn(deep[1]);

/* ─────────────────────────────────────────── appointment form */

const form = $('[data-appointment]');
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const data = new FormData(form);
  let ok = true;
  for (const name of ['name', 'phone']) {
    const field = form.elements[name].closest('.field');
    const valid = String(data.get(name) || '').trim().length > 1;
    field.classList.toggle('is-invalid', !valid);
    ok &&= valid;
  }
  if (!ok) return;
  const lines = [
    `Hello ${BRAND.name}, I'd like to book a private viewing.`,
    `Name: ${data.get('name')}`,
    `Phone: ${data.get('phone')}`,
    data.get('piece') && `Interested in: ${data.get('piece')}`,
    data.get('date') && `Preferred date: ${data.get('date')}`,
    data.get('note') && `Note: ${data.get('note')}`,
  ].filter(Boolean);
  window.open(whatsappLink(lines.join('\n')), '_blank', 'noopener');
});
