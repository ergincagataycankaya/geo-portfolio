/**
 * Renders the images shown before the 3D scene loads and where WebGL is missing.
 * Run after changing the scene or the places:
 *
 *     npm run build && npx vite preview --port 4173 &
 *     node scripts/stills.mjs            (needs Playwright and its Chromium)
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const SIZE = 900;
const out = new URL('../public/stills/', import.meta.url);
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE }, reducedMotion: 'reduce' });
await page.goto(process.argv[2] ?? 'http://localhost:4173/');
await page.waitForSelector('.live');
await page.addStyleTag({
  content: `html, body { background: none !important }
    .stage { position: fixed !important; inset: 0 !important; width: ${SIZE}px !important; z-index: 9 }
    main, .core, .still, .labels, .legend { visibility: hidden !important }`,
});

const shoot = async (name) => {
  await page.waitForTimeout(1500);
  const png = (await page.screenshot({ omitBackground: true })).toString('base64');
  const webp = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/webp', 0.78).split(',')[1];
  }, png);
  writeFileSync(new URL(`${name}.webp`, out), Buffer.from(webp, 'base64'));
};

await shoot('globe');
const stops = await page.$$eval('.stop', (els) => els.map((e) => [e.id, e.dataset.scenes.split(' ')]));
const done = new Set();
for (const [id, scenes] of stops) {
  await page.evaluate((i) => document.getElementById(i).scrollIntoView(), id);
  await page.waitForTimeout(400);
  for (const scene of scenes) {
    if (done.has(scene)) continue;
    done.add(scene);
    await page.evaluate((s) => document.querySelector(`[data-scene="${s}"]`).click(), scene);
    await shoot(scene);
  }
}
await browser.close();
