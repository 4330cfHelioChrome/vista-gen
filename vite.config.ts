import { defineConfig } from 'vite';

// `base` must match the GitHub Pages path: https://<user>.github.io/vista-gen/
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
