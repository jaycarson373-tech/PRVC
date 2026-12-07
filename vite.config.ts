import { defineConfig } from 'vite';

// three.js (the hero head) is ~510 kB minified and loads lazily in its own chunk; everything else is small.
export default defineConfig({ build: { chunkSizeWarningLimit: 600 } });
