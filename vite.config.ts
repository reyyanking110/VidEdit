import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import deployment from './deploy/legacy.vercel.json';
const securityHeaders = Object.fromEntries(
  deployment.headers[0].headers.map((header) => [header.key, header.value]),
);

export default defineConfig({
  plugins: [react()],
  server: { host: '0.0.0.0', allowedHosts: ['.e2b.app'], port: 5173 },
  preview: { host: '0.0.0.0', allowedHosts: ['.e2b.app'], port: 4173, headers: securityHeaders },
  build: {
    target: 'es2022',
    // The only >1 MB chunk is the lazily loaded, embedded AAC WASM encoder.
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: (id) =>
          id.includes('/node_modules/mediabunny/') ? 'media-engine' : undefined,
      },
    },
  },
  worker: { format: 'es' },
  optimizeDeps: { include: ['mediabunny', '@mediabunny/aac-encoder'] },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
