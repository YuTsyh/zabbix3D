/// <reference types="vitest" />
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig, defaultExclude } from 'vitest/config';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Force a single three.js instance (stats-gl nests 0.170 → dual THREE breaks WebGL)
const threeRoot = path.resolve(__dirname, 'node_modules/three');

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, 'API_');
  const api = env.API_PROXY_TARGET || 'http://127.0.0.1:3000';
  const proxy = {
    '/api': { target: api, changeOrigin: true, xfwd: true },
    '/health': { target: api, changeOrigin: true },
  };
  return {
  plugins: [react()],
  resolve: {
    dedupe: ['three'],
    alias: {
      three: threeRoot,
    },
  },
  server: {
    fs: { allow: [__dirname, path.resolve(__dirname, '../backend/src/utils/kuai.ts')] }, host: '127.0.0.1', port: 5173, proxy },
  preview: { host: '127.0.0.1', port: 4173, proxy },
  build: {
    // three.js alone is ~1MB+ gzipped chunks are still large; split + higher limit
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          // Only top-level three (alias already collapses nested copies)
          if (norm.includes('/node_modules/three/')) return 'three';
          if (norm.includes('/node_modules/@react-three/')) return 'r3f';
          if (norm.includes('/node_modules/react-dom/') || /\/node_modules\/react\//.test(norm)) {
            return 'react-vendor';
          }
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
    exclude: [...defaultExclude, '**/tests/**'],
  },
  };
});
