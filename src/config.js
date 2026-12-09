/*
 * ─────────────────────────────────────────────────────────────
 *  Shop details & catalogue: edit this file to make it yours.
 * ─────────────────────────────────────────────────────────────
 */

export const BRAND = {
  name: 'Aurelle',
  tagline: 'Fine Jewellery',
  // Digits only, with country code (used for WhatsApp enquiries).
  whatsapp: '910000000000',
  phone: '+91 00000 00000',
  email: 'hello@yourstore.in',
  addressLines: ['Shop 00, Your Street', 'Your City 000 000'],
  hours: ['Mon – Sat · 11 am – 8:30 pm', 'Sunday · by appointment'],
  mapsUrl: 'https://maps.google.com/?q=jewellery+store',
  instagram: 'https://instagram.com/',
};

export const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'rings', label: 'Rings' },
  { id: 'earrings', label: 'Earrings' },
  { id: 'necklaces', label: 'Necklaces' },
  { id: 'bangles', label: 'Bangles' },
];

/*
 * model: which 3D model to build (see src/three/jewellery.js)
 * tryOn: ring | earring | necklace | bangle (which body part to track)
 * metal: default metal; metals: options offered in the product view
 */
export const PRODUCTS = [
  {
    id: 'eternelle-solitaire',
    name: 'Éternelle Solitaire',
    category: 'rings',
    kind: 'Ring',
    model: 'solitaire',
    tryOn: 'ring',
    metal: 'white18',
    metals: ['white18', 'yellow18', 'rose18'],
    stone: '1.00 ct round brilliant diamond',
    price: 245000,
    description:
      'A single round brilliant held high in a six-claw cathedral setting, so light reaches the stone from every side. The band is comfort-fit and slightly domed.',
    specs: [
      ['Centre stone', '1.00 ct · round brilliant'],
      ['Setting', 'Six-claw cathedral'],
      ['Band', '2.1 mm comfort-fit'],
    ],
  },
  {
    id: 'verdant-halo',
    name: 'Verdant Halo Ring',
    category: 'rings',
    kind: 'Ring',
    model: 'halo',
    tryOn: 'ring',
    metal: 'rose18',
    metals: ['rose18', 'yellow18', 'white18'],
    stone: 'Oval emerald, diamond halo',
    price: 118000,
    description:
      'A vivid oval emerald framed by a halo of round brilliant diamonds, set on a slim band. The halo is finished with hand-raised beads between every stone.',
    specs: [
      ['Centre stone', 'Oval emerald · approx. 6.7 × 4.9 mm'],
      ['Halo', 'Round brilliant diamonds'],
      ['Band', '1.9 mm comfort-fit'],
    ],
  },
  {
    id: 'starlight-studs',
    name: 'Starlight Studs',
    category: 'earrings',
    kind: 'Earrings',
    model: 'studs',
    tryOn: 'earring',
    metal: 'white18',
    metals: ['white18', 'yellow18', 'rose18'],
    stone: '2 × 0.50 ct diamonds, star halos',
    price: 168000,
    description:
      'A matched pair of round brilliants, each ringed by sixteen diamonds, large and small in turn, so the halo shines as an eight-pointed star. The halo stones lean outward a little, so the cluster catches light from every angle.',
    specs: [
      ['Centre stones', '2 × 0.50 ct · round brilliant'],
      ['Halo', '32 round brilliant diamonds'],
      ['Size', 'approx. 9.6 mm across'],
      ['Fastening', 'Screw back'],
    ],
  },
  {
    id: 'mandir-jhumkas',
    name: 'Mandir Jhumkas',
    category: 'earrings',
    kind: 'Earrings',
    model: 'jhumka',
    tryOn: 'earring',
    metal: 'yellow22',
    metals: ['yellow22', 'rose18'],
    stone: 'Rubies & pearls',
    price: 96500,
    description:
      'Temple-style jhumkas: a floral ruby stud above a hand-granulated dome, a ring of ruby cabochons and a fringe of pearls that sway as you move.',
    specs: [
      ['Stones', 'Ruby cabochons, pearls'],
      ['Finish', 'Hand granulation'],
      ['Length', 'approx. 3.4 cm'],
    ],
  },
  {
    id: 'rosa-pendant',
    name: 'Rosa Pendant',
    category: 'necklaces',
    kind: 'Necklace',
    model: 'pendant',
    tryOn: 'necklace',
    metal: 'yellow18',
    metals: ['yellow18', 'rose18', 'white18'],
    stone: 'Pear ruby, diamond halo',
    price: 134000,
    description:
      'A pear-cut ruby inside a halo of diamonds, hung from a fine cable chain. Sized to sit just below the collarbone.',
    specs: [
      ['Centre stone', 'Pear ruby · approx. 8.0 × 5.7 mm'],
      ['Halo', 'Round brilliant diamonds'],
      ['Chain', '45 cm cable chain'],
    ],
  },
  {
    id: 'noor-kada',
    name: 'Noor Diamond Kada',
    category: 'bangles',
    kind: 'Bangle',
    model: 'kada',
    tryOn: 'bangle',
    metal: 'yellow22',
    metals: ['yellow22', 'rose18', 'white18'],
    stone: '60 round diamonds',
    price: 289000,
    description:
      'A solid kada with a channel of sixty round brilliant diamonds running all the way around, edged with fine milgrain on both sides.',
    specs: [
      ['Stones', '60 × round brilliant'],
      ['Size', '2.6 (62 mm inner)'],
      ['Width', '9.5 mm'],
    ],
  },
];

export const formatPrice = (n) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);

export const whatsappLink = (text) =>
  `https://wa.me/${BRAND.whatsapp}?text=${encodeURIComponent(text)}`;
