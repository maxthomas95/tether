import { defineConfig } from 'vite';
import { remoteProbePlugin } from './scripts/remote-probe-plugin.mjs';

export default defineConfig({
  plugins: [remoteProbePlugin()],
  build: {
    rollupOptions: {
      external: [
        'node-pty',
        'ssh2',
      ],
    },
  },
});
