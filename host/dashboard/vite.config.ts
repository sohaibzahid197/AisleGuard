import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Built output is served by the AisleGuard backend at http://127.0.0.1:7601/.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1000 },
  server: { proxy: { '/api': 'http://127.0.0.1:7601' } },
});
