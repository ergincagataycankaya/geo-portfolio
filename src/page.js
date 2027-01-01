/** Renders the page body to HTML at build time. */
import { profile } from './data.js';
import { stops, sites, scenes, span, laneCount, countryCount } from './journey.js';

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/(\d) TB/g, '$1\u00a0TB');

const at = (year) => ((year - span.from) / (span.to - span.from)).toFixed(4);

const years = [];
for (let y = span.from; y <= span.to; y += 1) years.push(y);

const timeline = () => `
<nav class="core" aria-label="Timeline" style="--lanes:${laneCount};--years:${span.to - span.from}">
  <div class="wood" aria-hidden="true"></div>
  ${years
    .filter((y) => (y - span.from) % 3 === 0)
    .map((y) => `<span class="year" aria-hidden="true" style="--a:${at(y)}">${y}</span>`)
    .join('')}
  ${stops
    .flatMap((s) =>
      s.entries.map((e) => {
        const label = `${e.meta}: ${e.title}, ${s.town}`;
        return `<a class="bar ${e.category}" href="#${s.id}" title="${esc(label)}" aria-label="${esc(label)}" data-category="${e.category}" style="--a:${at(e.start)};--b:${at(e.end)};--lane:${e.lane}"></a>`;
      }),
    )
    .join('\n  ')}
</nav>`;

const stopSection = (s) => `
<section class="stop" id="${s.id}" data-slug="${s.slug}" data-scenes="${s.scenes.join(' ')}">
  <h2>${esc(s.town)}</h2>
  <p class="region">${esc(s.place.split(', ').slice(1).join(', '))}</p>
  ${s.entries
    .map(
      (e) => `<article class="${e.category}" data-category="${e.category}">
    <h3>${esc(e.title)}</h3>
    <p class="org">${esc(e.org)}</p>
    <p class="dates">${esc(e.meta)}</p>
    <p>${esc(e.body)}</p>
  </article>`,
    )
    .join('\n  ')}
</section>`;

const imageYears = [...new Set(Object.values(scenes).map((s) => s.date.slice(0, 4)))].sort().join(', ');

const link = (href, text) => `<li><a href="${esc(href)}">${esc(text)}</a></li>`;

export const renderPage = () => `
<div class="view">
  <div class="stage" id="stage">
    <img class="still" id="still" src="/stills/globe.webp" width="900" height="900" alt="Relief globe with a line joining the places on this page" fetchpriority="high" />
    <canvas id="scene" aria-hidden="true"></canvas>
    <div class="labels" id="labels" aria-hidden="true"></div>
    <div class="legend">
      <div class="tabs" id="scenes" role="group" aria-label="3D view"></div>
      <p id="caption"></p>
    </div>
  </div>
  ${timeline()}
</div>
<main>
  <section class="intro" id="top">
    <h1>${esc(profile.name)}</h1>
    <p class="role">${esc(profile.role)}</p>
    <p>This map follows my degrees and jobs since ${span.from}, through ${sites.length} places in ${countryCount} countries. Scroll to travel between them, or pick one on the globe.</p>
    <div class="tabs filter" id="filter" role="group" aria-label="Show on the map">
      <button type="button" data-filter="all" aria-pressed="true">All</button>
      <button type="button" data-filter="education" aria-pressed="false">Education</button>
      <button type="button" data-filter="experience" aria-pressed="false">Experience</button>
    </div>
  </section>
  ${stops.map(stopSection).join('')}
  <section class="contact" id="contact">
    <h2>Contact</h2>
    <ul>
      ${link(`mailto:${profile.email}`, profile.email)}
      ${link(profile.homeUrl, 'Main portfolio, ergin.ca')}
      ${link(profile.links.linkedin, 'LinkedIn')}
      ${link(profile.links.github, 'GitHub')}
      ${link(profile.links.orcid, 'ORCID')}
    </ul>
    <p class="credits">Terrain images contain modified Copernicus Sentinel data ${imageYears}. Globe image: NASA Blue Marble. Elevation: Terrain Tiles by Mapzen on AWS. Coastlines: Natural Earth.</p>
  </section>
</main>
<script type="application/json" id="sites">${JSON.stringify({ sites, scenes: Object.fromEntries(Object.entries(scenes).map(([id, { label, note, km, min, max, sun, date, pin, exaggeration }]) => [id, { label, note, km, min, max, sun, date, pin, exaggeration }])) }).replace(/</g, '\\u003c')}</script>`;
