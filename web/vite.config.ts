import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// The API runs on :8080 (npm start). In development Vite proxies /api to it, so the session cookie stays same-origin.
export default defineConfig({
  root: import.meta.dirname,
  plugins: [preact()],
  // The build carries the version of the code it was made from (the commit the image is built from), so the page can tell when the server has a newer one.
  define: { __APP_VERSION__: JSON.stringify(process.env.GIT_SHA?.trim() || 'dev') },
  build: { outDir: '../dist/web', emptyOutDir: true, sourcemap: false },
  server: { proxy: { '/api': 'http://localhost:8080' } },
});
