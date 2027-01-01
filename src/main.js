const $ = (id) => document.getElementById(id);
const stage = $('stage');
const still = $('still');
const caption = $('caption');
const canvas = $('scene');
const narrow = matchMedia('(max-width: 860px) and (orientation: portrait)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const { sizeKm, sites } = JSON.parse($('sites').textContent);
const siteOf = Object.fromEntries(sites.map((s) => [s.slug, s]));

const sections = [...document.querySelectorAll('main > section')];
const bars = [...document.querySelectorAll('.bar')];
document.documentElement.classList.add('js');

let scene = null;
let fallback = false; // true once we know the 3D scene cannot run
let current = null; // the section in view
let visibleStops = [];

const readStops = () => {
  visibleStops = sections.filter((s) => s.dataset.slug && !s.hidden);
};
const stopList = () => visibleStops.map((s) => ({ id: s.id, slug: s.dataset.slug }));

/* ---- Which section is in view ---- */

const show = () => {
  const slug = current.dataset.slug;
  const site = siteOf[slug];
  for (const b of bars) {
    if (b.hash === `#${current.id}`) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  }
  caption.textContent = site?.exaggeration
    ? `${sizeKm} km of land around ${site.town}, heights ×${site.exaggeration}`
    : '';
  scene?.go(slug ? visibleStops.indexOf(current) : null);
  if (fallback) still.src = `/stills/${site?.exaggeration ? slug : 'globe'}.webp`;
};

let settle;
const locate = () => {
  const vh = innerHeight;
  const line = narrow.matches ? vh * 0.75 : vh * 0.5;
  let next = sections[0];
  for (const s of sections) if (!s.hidden && s.getBoundingClientRect().top <= line) next = s;
  if (next === current) return;
  current = next;
  // A jump along the timeline scrolls past other stops: only fly to the last one.
  clearTimeout(settle);
  settle = setTimeout(show, 90);
};

let queued = false;
const onScroll = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    locate();
  });
};
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', onScroll);

/* ---- Filter ---- */

$('filter').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const want = button.dataset.filter;
  for (const b of $('filter').children) b.setAttribute('aria-pressed', String(b === button));
  const off = (el) => want !== 'all' && el.dataset.category !== want;
  for (const b of bars) b.hidden = off(b);
  for (const s of sections) {
    if (!s.dataset.slug) continue;
    const articles = [...s.querySelectorAll('article')];
    for (const a of articles) a.hidden = off(a);
    s.hidden = articles.every((a) => a.hidden);
  }
  readStops();
  scene?.setStops(stopList());
});

/* ---- 3D scene: loaded after the page has painted and gone quiet ---- */

const useStills = () => {
  scene = null;
  fallback = true;
  stage.classList.remove('live');
  canvas.style.display = 'none';
  $('labels').textContent = '';
  if (current) show();
};

const start = async () => {
  try {
    const { createScene } = await import('./scene.js');
    scene = await createScene({
      canvas,
      labels: $('labels'),
      sites,
      sizeKm,
      stops: stopList(),
      reduced,
      onPick: (id) => $(id).scrollIntoView(),
      onLost: useStills,
    });
    if (current) show();
    stage.classList.add('live');
  } catch (error) {
    console.warn('3D scene unavailable, showing still images.', error);
    useStills();
  }
};

const whenIdle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 200));

const afterLoad = () => {
  whenIdle(start);
  whenIdle(async () => {
    const { startAnalytics } = await import('./analytics.js');
    startAnalytics();
  });
};

readStops();
locate();
if (document.readyState === 'complete') afterLoad();
else addEventListener('load', afterLoad, { once: true });
