import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Plain http on localhost: browsers allow camera access there without HTTPS.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: { port: 5173, watch: { ignored: ['**/release/**'] } },
  // The detector is a module worker (OpenCV.js is bundled into its own chunk).
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 15000 },
});
