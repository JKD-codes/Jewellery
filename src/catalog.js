import { PRODUCTS as MODELLED } from './config.js';

/*
 * The catalogue the site shows: the modelled pieces from config.js, two
 * photo samples, and every photo piece staff have made live.
 *
 * DEMO STORAGE: staff pieces are kept in this browser's localStorage, so a
 * piece made live on the staff page shows up on the shop page in the same
 * browser. In production this file reads the `products` table (status =
 * live) from the database instead, and the photos come from file storage.
 */

const KEY = 'sitara.staffProducts';
const base = import.meta.env.BASE_URL;

export const SAMPLE_PRODUCTS = [
  {
    id: 'sample-photo-jhumka',
    name: 'Photo Jhumkas (sample)',
    category: 'earrings',
    kind: 'Earrings',
    model: 'photo',
    tryOn: 'earring',
    metal: 'yellow22',
    metals: ['yellow22'],
    stone: 'Photo try-on demo',
    price: 42000,
    description:
      'A sample of photo try-on: this pair was never modelled in 3D. It is one cut-out photo, shown at its real size and hung from the ear lobe.',
    specs: [
      ['Try-on', 'From a photo'],
      ['Length', '34 mm'],
    ],
    photo: { src: `${base}samples/jhumka.png`, w: 20.4, h: 34, hang: { x: 0.5, y: 0.03 } },
  },
  {
    id: 'sample-photo-necklace',
    name: 'Photo Ruby Necklace (sample)',
    category: 'necklaces',
    kind: 'Necklace',
    model: 'photo',
    tryOn: 'necklace',
    metal: 'yellow22',
    metals: ['yellow22'],
    stone: 'Photo try-on demo',
    price: 86000,
    description:
      'A sample of photo try-on for necklaces: one cut-out photo, placed at the base of the neck and sized from the shoulders.',
    specs: [
      ['Try-on', 'From a photo'],
      ['Width', '130 mm'],
    ],
    photo: { src: `${base}samples/necklace.png`, w: 130, h: 132, hang: { x: 0.5, y: 0 } },
  },
];

export function loadStaffProducts() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Throws if the browser's storage is full (each photo is ~100–300 KB). */
export function saveStaffProducts(list) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function getProducts() {
  const live = loadStaffProducts().filter((p) => p.status === 'live');
  return [...MODELLED, ...SAMPLE_PRODUCTS, ...live];
}
