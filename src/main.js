const $ = (id) => document.getElementById(id);
const stage = $('stage');
const still = $('still');
const caption = $('caption');
const canvas = $('scene');
const narrow = matchMedia('(max-width: 860px) and (orientation: portrait)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const { sites, scenes } = JSON.parse($('sites').textContent);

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
const scenesOf = (section) => section.dataset.scenes?.split(' ').filter(Boolean) ?? [];
const stopList = () => visibleStops.map((s) => ({ id: s.id, slug: s.dataset.slug, scene: scenesOf(s)[0] }));

/* ---- Which section is in view ---- */

const chosen = {}; // section id to the scene picked there
const niceDate = (iso) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const showScene = () => {
  const ids = scenesOf(current);
  const id = chosen[current.id] ?? ids[0];
  const s = scenes[id];
  const tabs = $('scenes');
  tabs.replaceChildren(
    ...ids.map((option) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: scenes[option].label });
      button.dataset.scene = option;
      button.setAttribute('aria-pressed', String(option === id));
      return button;
    }),
  );
  caption.textContent = s
    ? [`${s.km} km across`, s.note, `Sentinel-2, ${niceDate(s.date)}`, `heights ×${s.exaggeration}`].filter(Boolean).join(', ')
    : '';
  scene?.go(ids.length || current.dataset.slug ? visibleStops.indexOf(current) : null, id);
  if (fallback) still.src = `/stills/${id ?? 'globe'}.webp`;
};

const show = () => {
  for (const b of bars) {
    if (b.hash === `#${current.id}`) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  }
  showScene();
};

$('scenes').addEventListener('click', (event) => {
  const option = event.target.closest('button')?.dataset.scene;
  if (!option) return;
  chosen[current.id] = option;
  showScene();
  $('scenes').querySelector(`[data-scene="${option}"]`).focus();
});

let settle;
const locate = () => {
  const vh = innerHeight;
  const line = narrow.matches ? vh * 0.75 : vh * 0.5;
  let next = sections[0];
  for (const s of sections) if (!s.hidden && s.getBoundingClientRect().top <= line) next = s;
  const box = next.getBoundingClientRect();
  scene?.orbit(Math.max(-1, Math.min(1, ((line - box.top) / box.height) * 2 - 1)));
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
      scenes,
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
