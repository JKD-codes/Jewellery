import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: true,
  },
  // Pre-bundle the lazily loaded try-on dependency so the dev server does not
  // reload the page the first time the studio opens.
  optimizeDeps: {
    include: ['@mediapipe/tasks-vision', 'three', 'three/addons/controls/OrbitControls.js'],
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 900,
  },
});
