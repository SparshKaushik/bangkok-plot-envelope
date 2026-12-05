/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { host: true, port: 5173, allowedHosts: ['.trycloudflare.com'] },
  preview: { host: true, port: 4173, allowedHosts: ['.trycloudflare.com'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1100, // maplibre-gl alone is ~1 MB minified
    rolldownOptions: {
      output: {
        // Vendor chunks load in parallel and stay cached across app deploys.
        codeSplitting: {
          groups: [
            { name: 'maplibre', test: /node_modules[\\/]maplibre-gl/ },
            { name: 'three', test: /node_modules[\\/]three/ },
            { name: 'geometry', test: /node_modules[\\/](clipper2-ts|earcut|terra-draw|pmtiles)/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
  test: { include: ['src/**/*.test.ts'] },
});
