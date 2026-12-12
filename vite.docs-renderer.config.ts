import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  // Forge runs both renderers from this root. Keep their optimized dependencies separate.
  cacheDir: 'node_modules/.vite-docs',
  resolve: {
    alias: {
      '@shared': '/src/shared',
    },
  },
  build: {
    rollupOptions: {
      input: resolve(__dirname, 'docs-window.html'),
    },
  },
});
