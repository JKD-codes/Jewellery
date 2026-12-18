import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
    rollupOptions: {
      // The shop, and the staff page where pieces are photographed and made live.
      input: { main: resolve(import.meta.dirname, 'index.html'), staff: resolve(import.meta.dirname, 'staff.html') },
    },
  },
});
