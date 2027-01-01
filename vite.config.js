import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { renderPage } from './src/page.js';

/**
 * Writes the whole page into index.html, with its styles inline, so the text shows
 * before any JavaScript runs. Restart the dev server after editing data.js or page.js.
 */
const staticPage = () => ({
  name: 'static-page',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) =>
      html
        .replace('<!--styles-->', () => `<style>${readFileSync(new URL('./src/style.css', import.meta.url), 'utf8')}</style>`)
        .replace('<!--page-->', () => renderPage()),
  },
  handleHotUpdate({ file, server }) {
    if (file.endsWith('/src/style.css')) server.ws.send({ type: 'full-reload' });
  },
});

// https://vite.dev/config/
export default defineConfig({
  plugins: [staticPage()],
  // Honour PORT so the dev server can share a machine with other Vite projects.
  server: { port: Number(process.env.PORT) || 5173 },
});
