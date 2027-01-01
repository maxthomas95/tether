import { defineConfig } from 'vite';
import { channelDefine } from './vite.channel';

export default defineConfig({
  define: channelDefine,
  resolve: {
    alias: {
      '@shared': '/src/shared',
    },
  },
  build: {
    rollupOptions: {
      external: [
        'node-pty',
        'ssh2',
      ],
    },
  },
});
