import { defineConfig } from 'vitest/config';
import { remoteProbePlugin } from './scripts/remote-probe-plugin.mjs';

export default defineConfig({
  plugins: [remoteProbePlugin()],
  define: { __APP_VERSION__: JSON.stringify('0.0.0') },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'lcov', 'html'],
      // Include untested application code so the baseline is representative.
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.ts', 'src/**/*.test-helper.ts', 'src/**/__mocks__/**', 'src/**/*.d.ts'],
    },
  },
});
