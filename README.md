# geo-portfolio

A map of degrees and jobs. Scrolling moves a relief globe from one place to the next,
and at each stop a disc of satellite imagery on real terrain lifts out of it. Plain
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
globe. To give it terrain, bake its scenes and redraw the still images:

```bash
pip install numpy pillow scipy rasterio pyproj mgrs
node scripts/scenes.mjs | python3 scripts/bake_scenes.py <town>-near <town>-wide

npm run build && npx vite preview --port 4173 &
node scripts/stills.mjs   # needs Playwright
```

Each place has a near view (16 km across) and a wide view (44 km). `extraScenes` in
`src/data.js` adds others, such as the 2021 Manavgat wildfire.

## How it loads

1. `index.html` holds all the text and styles, written at build time by
   [`src/page.js`](src/page.js). It reads without JavaScript.
2. `public/stills/globe.webp` shows the globe at once.
3. After the page has loaded, [`src/scene.js`](src/scene.js) draws the same globe in
   WebGL and replaces the image. Frames are drawn only while something moves.
4. Each stop loads its heights and a small image, then a larger image on big screens.

Without WebGL 2 the still images in `public/stills` stand in for the scene. With
reduced motion switched on, the scene jumps between stops instead of flying.

## Data

- **Terrain images:** Copernicus Sentinel-2, 10 m bands, from AWS Open Data. Credit line:
  "Contains modified Copernicus Sentinel data" with the years. Dates are in `src/terrain.json`.
- **Globe image:** NASA Blue Marble.
- **Elevation:** Terrain Tiles by Mapzen, on AWS Open Data.
- **Coastlines and lakes:** Natural Earth 1:50m.
- **Typeface:** Ysabeau, SIL Open Font License (`public/fonts/OFL.txt`).

The site makes no requests to map or font services and needs no API key.

## Deployment

Vercel deploys every push to `main` to production. Pushes to other branches get
preview deployments.
