/** Everything the page and the 3D scene derive from data.js. */
import { entries, extraScenes } from './data.js';
import terrain from './terrain.json' with { type: 'json' };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "Jan 2021" to 2021.0; a bare year covers the whole year. */
const toYear = (text, isEnd) => {
  const [, month, year] = text.trim().match(/^(?:([A-Za-z]{3})[a-z]* )?(\d{4})$/) ?? [];
  if (!year) throw new Error(`Cannot read the date "${text}" in src/data.js`);
  if (!month) return Number(year) + (isEnd ? 1 : 0);
  return Number(year) + (MONTHS.indexOf(month.toLowerCase()) + (isEnd ? 1 : 0)) / 12;
};

const slugify = (s) =>
  s
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, '-');

const today = new Date();
const now = today.getFullYear() + (today.getMonth() + 1) / 12;

const dated = entries
  .map((e) => {
    const [from, to] = e.meta.split('–');
    return {
      ...e,
      start: toYear(from, false),
      end: to.trim() === 'Present' ? now : toYear(to, true),
      town: e.place.split(',')[0],
      slug: slugify(e.place.split(',')[0]),
    };
  })
  .sort((a, b) => a.start - b.start);

/** The timeline runs from the first January to the latest end date. */
export const span = {
  from: Math.floor(dated[0].start),
  to: Math.max(...dated.map((e) => e.end)),
};

/** Lane for each timeline bar, so that overlapping entries sit side by side. */
const laneEnds = [];
for (const e of dated) {
  let lane = laneEnds.findIndex((end) => end <= e.start + 1e-6);
  if (lane < 0) lane = laneEnds.length;
  laneEnds[lane] = e.end;
  e.lane = lane;
}
export const laneCount = laneEnds.length;

/** Stops in the order they began. Entries that begin together in one place share a stop. */
export const stops = dated.reduce((acc, e) => {
  const last = acc.at(-1);
  if (last && last.slug === e.slug && last.entries[0].start === e.start) last.entries.push(e);
  else acc.push({ id: e.id, slug: e.slug, town: e.town, place: e.place, lat: e.lat, lon: e.lon, entries: [e] });
  return acc;
}, []);

export const sites = [...new Map(stops.map((s) => [s.slug, s])).values()].map(({ slug, town, lat, lon }) => ({
  slug,
  town,
  lat,
  lon,
}));

/** Every 3D scene: two distances for each place, then the extra ones from data.js. */
export const sceneList = [
  ...sites.flatMap((s) => [
    { id: `${s.slug}-near`, label: 'Near', lat: s.lat, lon: s.lon, km: 16, bands: 'natural', pin: true },
    { id: `${s.slug}-wide`, label: 'Wide', lat: s.lat, lon: s.lon, km: 44, bands: 'natural', pin: true },
  ]),
  ...extraScenes,
];

/** The scenes that have been baked, with what the page needs to show them. */
export const scenes = Object.fromEntries(
  sceneList
    .filter((s) => terrain[s.id])
    .map((s) => {
      const t = terrain[s.id];
      // True heights where the land is steep; flatter land is raised so its shape can be seen.
      const exaggeration = Math.max(1.5, Math.min(4, Math.round(((0.075 * s.km * 1000) / (t.max - t.min)) * 2) / 2));
      return [s.id, { ...s, ...t, exaggeration }];
    }),
);

for (const stop of stops) {
  const listed = stop.entries.flatMap((e) => e.scenes ?? []);
  stop.scenes = (listed.length ? listed : [`${stop.slug}-near`, `${stop.slug}-wide`]).filter((id) => scenes[id]);
}

export const countryCount = new Set(entries.map((e) => e.country)).size;
