# geo-portfolio

A map of degrees and jobs. Scrolling moves a relief globe from one place to the next,
and at each stop a disc of the real terrain around that place lifts out of it. Plain
HTML, CSS, JavaScript and WebGL 2, built with Vite.

**Live:** [geo-portfolio-one.vercel.app](https://geo-portfolio-one.vercel.app/) ·
linked from [ergin.ca](https://ergin.ca)

Inspired by [noahweidig.com/geo-portfolio](https://noahweidig.com/geo-portfolio/).

## Development

```bash
npm install
npm run dev
```

The dev server uses port 5173, or `PORT` if it is set.

## Build

```bash
npm run build
```

## Content

All career and education entries live in [`src/data.js`](src/data.js), each tied to
a latitude/longitude. Order on the page, timeline bars, place count and route all come
from that file. Restart the dev server after editing it.

A new entry at an existing place needs nothing else. A new place works at once on the
globe; to give it a terrain disc, bake its elevation and redraw the still images:

```bash
pip install numpy pillow scipy pyshp
node scripts/places.mjs | python3 scripts/bake_terrain.py

npm run build && npx vite preview --port 4173 &
node scripts/stills.mjs   # needs Playwright
```

## How it loads

1. `index.html` holds all the text and styles, written at build time by
   [`src/page.js`](src/page.js). It reads without JavaScript.
2. `public/stills/globe.webp` shows the globe at once.
3. After the page has loaded, [`src/scene.js`](src/scene.js) draws the same globe in
   WebGL and replaces the image. Frames are drawn only while something moves.

Without WebGL 2 the still images in `public/stills` stand in for the scene. With
reduced motion switched on, the scene jumps between stops instead of flying.

## Data

- **Elevation:** Terrain Tiles by Mapzen, on AWS Open Data.
- **Coastlines and lakes:** Natural Earth 1:50m.
- **Typeface:** Ysabeau, SIL Open Font License (`public/fonts/OFL.txt`).

The site makes no requests to map or font services and needs no API key.

## Deployment

Vercel deploys every push to `main` to production. Pushes to other branches get
preview deployments.
