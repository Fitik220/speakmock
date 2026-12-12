import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@shared': fileURLToPath(new URL('../shared/src', import.meta.url)) },
  },
  server: {
    port: 5173,
    // API_PROXY: a second local instance (e.g. on the local database).
    proxy: { '/api': process.env.API_PROXY || 'http://localhost:3001' },
  },
});
