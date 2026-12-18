# Sitara: jewellery showcase with live try-on

A one-page jewellery site. Every piece is modelled in real-time 3D: visitors can turn it in their hand, change the metal, and try it on live with their camera. Rings and kadas track the hand, earrings the face, and necklaces the shoulders. Hanging parts (jhumkas, pendants, a loose kada) move with real physics.

Everything runs in the browser, on the visitor's device. The camera feed is never uploaded. Built with Vite, Three.js and MediaPipe. Every tool used is free.

"Sitara", the products, prices and contact details are placeholders. Replace them in `src/config.js`.

## Run it locally

You need Node.js 18 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173. Browsers allow the camera on `localhost`, so the try-on works there too.

## Make it yours: `src/config.js`

All shop details and the catalogue live in this one file.

- **`BRAND`**: name, tagline, WhatsApp number (digits only, with country code), phone, email, address, opening hours, Google Maps link, Instagram. The appointment form and "Enquire" buttons open WhatsApp with the message already filled in.
- **`PRODUCTS`**: one entry per piece.
  - `id`: used in links, for example `/#try-on=mandir-jhumkas` opens the try-on with that piece.
  - `name`, `kind`, `category`, `stone`, `description`, `specs`: the text shown on the card and in the product view.
  - `price`: in rupees, formatted automatically.
  - `model`: which 3D model to draw: `solitaire`, `halo`, `studs`, `jhumka`, `pendant` or `kada`. The models are built in code (`src/three/jewellery.js`). A new product can reuse one with a different name, metal and price.
  - `tryOn`: what to track: `ring`, `earring`, `necklace` or `bangle`.
  - `metal`, `metals`: the default metal and the choices offered: `yellow18`, `yellow22`, `rose18`, `white18`.

## Deploy to Vercel (free)

1. Push this folder to a GitHub repository.
2. In Vercel, choose **Add New → Project** and import the repository. `vercel.json` already sets the build (`npm run build`), the output folder (`dist`) and the headers. Nothing else needs changing.
3. Deploy. Vercel serves the site over HTTPS, which browsers require before they allow the camera.

You can also deploy from your computer with the Vercel CLI: `npx vercel` for a preview, `npx vercel --prod` for the live site.

## Test on a phone

The camera only works on `https://` pages and on `localhost`. Opening the dev server by its network address (`http://192.168.x.x:5173`) shows the site, but the try-on reports that the camera needs a secure connection. Use one of these instead:

- **A Vercel preview.** Push to any branch other than the live one; Vercel builds it and gives it its own HTTPS link. Open that link on the phone. This works on iPhone and Android.
- **Android over USB, no deploy.** Turn on USB debugging on the phone and connect it to the computer. In Chrome on the computer, open `chrome://inspect`, choose **Port forwarding** and forward port `5173` to `localhost:5173`. Then on the phone, open `http://localhost:5173`. The phone treats it as `localhost`, so the camera works, and code changes reload instantly.

When the try-on opens, the browser asks for the camera. On iPhone, Safari also asks for **motion and orientation**. Allowing it lets earrings and pendants hang with true gravity when the phone is tilted. Without it they hang toward the bottom of the screen, which is right when the phone is held upright.

Things to check on the phone: rings on the back of the hand, the kada with the forearm raised and lowered (it should slide) and with the wrist bent, jhumkas and studs while turning the head (only the ear you can see should show its earring), the necklace with shoulders in view, the size slider, and saving a photo. To move the earrings onto your own lobes, drag one; the position is remembered, and a double tap resets it.

## Photo try-on (no 3D modelling)

Earrings, necklaces and bangles can also be added from a photo, with no 3D model, on the staff page (`/staff.html`, a React page; also linked in the footer as "Staff: add a piece"):

1. Choose **Earrings**, **Necklace** or **Bangles**, then **Single piece** or **Pair** (earrings and bangles).
2. Take or upload a photo on a plain background (dark cloth for pearls and white stones).
   - Earrings: lying flat, hook at the top. A pair: side by side, a finger's width apart.
   - Necklace: flat in a U shape, clasp at the top.
   - Bangles: standing on edge, photographed from the side so the band shows as a strip. A pair: side by side.
3. Check the cut-out. A pair is split automatically: the piece on the left of the photo is the **Left** one and shows on the left of the screen, the right one on the right (**Swap left / right** if needed). Tap an earring to move its hang point onto the hook.
4. Enter the real size of one piece in mm (a pair shares the same scale), a name and a price, press **Make live**, then **Try it on now**.

In the try-on, each ear (or wrist) wears the piece for its side of the screen; a single photo is mirrored for the other side. Earrings swing with the jhumka physics; necklaces sit at the base of the neck, sized from the shoulders; a bangle's side photo is wrapped round the wrist as a curved band. Samples are in `public/samples/`.

This is a demo of the pipeline: background removal is a colour key that runs in the browser (`src/staff/cutout.js`), and pieces are saved in that browser's localStorage (`src/catalog.js`), so they show only on the device that added them. For production, swap in an AI cut-out (BiRefNet) and a database plus file storage.

| Path | What it does |
| --- | --- |
| `src/three/photo.js` | Builds photo pieces at real size in mm: flat pictures for earrings and necklaces, a wrapped band for bangles, and left/right pictures for pairs. |
| `src/catalog.js` | The catalogue: modelled pieces, photo samples, and staff pieces that are live. |
| `staff.html`, `src/staff/` | The React staff page (`App.jsx`), its styles (built on the shop's `styles.css`), and the cut-out and pair splitting (`cutout.js`). |
| `public/_headers` | The same headers as `vercel.json`, for Cloudflare Pages. |

## Build

```bash
npm run build     # production files in dist/
npm run preview   # serve dist/ locally to check it
```

`npm install`, `npm run dev` and `npm run build` copy MediaPipe's WebAssembly runtime into `public/mediapipe/` (see `scripts/copy-mediapipe.mjs`), so it always matches the installed package. The tracking models download from Google's MediaPipe storage the first time someone opens the try-on, and the browser caches them after that.

## How it is put together

| Path | What it does |
| --- | --- |
| `index.html`, `src/styles.css` | Page structure and styling (responsive down to 360 px phones, portrait and landscape). |
| `src/main.js` | Navigation, product cards and filters, product view, appointment form, opening the try-on. |
| `src/three/` | The 3D side: jewellery models (`jewellery.js`, `geometry.js`), metal and gem materials, lighting and the shared canvas that draws the small 3D views. |
| `src/tryon/studio.js` | The try-on screen. Each camera frame is copied once. The tracker reads that copy and the same copy is drawn behind the jewellery, so the piece never lags behind the picture. |
| `src/tryon/trackers.js` | Loads MediaPipe's face, hand or pose tracker on demand (GPU, falling back to CPU). |
| `src/tryon/anchors.js` | Turns tracked landmarks into a position, rotation and true-to-life scale for each piece, with invisible stand-ins for the head, neck, finger and wrist so jewellery passes behind them. |
| `src/tryon/forearm.js` | Finds which way the forearm runs from the picture itself (the hand tracker only sees the hand), so a kada stays on the arm when the wrist bends. |
| `src/tryon/glints.js` | The small star-shaped flashes on diamonds in the try-on, which brighten as a stone turns toward the camera. |
| `src/tryon/filters.js` | Smoothing for the tracking, and the physics: pendulums for jhumkas and pendants (the bell, the clapper inside it and each rim pearl swing on their own), and a sliding, friction-held kada. |
| `src/tryon/gravity.js` | Which way is down: the bottom of the screen, or true gravity from the phone's tilt sensor when it has one. |
