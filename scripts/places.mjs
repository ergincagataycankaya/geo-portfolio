// Prints the places in src/data.js as JSON, for scripts/bake_terrain.py.
import { sites } from '../src/journey.js';
console.log(JSON.stringify(sites.map(({ slug, lat, lon }) => ({ slug, lat, lon }))));
