import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// Absolute URLs for link previews (og:image must be absolute). SITE_URL wins; on Vercel
// the production domain is known at build time; locally the links stay relative.
const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const siteUrl = (process.env.SITE_URL || (vercelHost ? `https://${vercelHost}` : '')).replace(
  /\/+$/,
  '',
);
const siteUrlPlugin = (): Plugin => ({
  name: 'site-url',
  transformIndexHtml: (html) => html.replaceAll('__SITE_URL__', siteUrl),
});

export default defineConfig({
  plugins: [react(), siteUrlPlugin()],
  resolve: {
    alias: { '@shared': fileURLToPath(new URL('../shared/src', import.meta.url)) },
  },
  server: {
    port: 5173,
    // API_PROXY: a second local instance (e.g. on the local database).
    proxy: { '/api': process.env.API_PROXY || 'http://localhost:3001' },
  },
});
