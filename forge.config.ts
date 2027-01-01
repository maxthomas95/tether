import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerZIP } from '@electron-forge/maker-zip';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import path from 'node:path';
import fs from 'node:fs';
import { IS_NEXT_BUILD } from './vite.channel';

const config: ForgeConfig = {
  packagerConfig: {
    // Tether Next gets its own name and icon so the two can be told apart in
    // the taskbar and Task Manager.
    ...(IS_NEXT_BUILD ? { name: 'Tether Next', executableName: 'Tether Next' } : {}),
    icon: IS_NEXT_BUILD ? './assets/icon-next' : './assets/icon',
    asar: {
      unpack: '**/node_modules/{node-pty,ssh2}/**',
    },
    // `cli-tools/tether-cli-hook` ships outside the asar: it's invoked by the
    // CLIs themselves (via `command` in Claude's settings.json and `notify`
    // in Codex's config.toml), so it has to be a real path on disk — not
    // a bundled asar entry.
    extraResource: ['cli-tools/tether-cli-hook'],
  },
  rebuildConfig: {
    // Skip native module rebuild during dev — prebuilt N-API binaries work.
    // VS 2025 (v18) is not yet recognized by @electron/node-gyp.
    onlyModules: [],
  },
  hooks: {
    // Copy externalized node_modules (and their full transitive dep graphs)
    // into the packaged app before ASAR creation. Vite externalizes node-pty
    // and ssh2 (see vite.main.config.ts) so they aren't bundled — without
    // this hook they'd be missing from the asar entirely. We walk each
    // module's package.json recursively so adding/removing transitive deps
    // upstream doesn't silently break the build (e.g. ssh2 -> asn1 ->
    // safer-buffer was missed by the previous hardcoded list, breaking SSH
    // sessions in v0.1.3).
    packageAfterCopy: async (_config, buildPath) => {
      const nodeModulesPath = path.join(buildPath, 'node_modules');
      if (!fs.existsSync(nodeModulesPath)) {
        fs.mkdirSync(nodeModulesPath, { recursive: true });
      }

      const externalModules = ['node-pty', 'ssh2'];
      const srcModules = path.resolve(__dirname, 'node_modules');

      // Recursively collect a module + every dep listed in its package.json
      // (dependencies and optionalDependencies). Assumes a flat node_modules
      // layout, which is what npm 7+ produces for this project.
      const collect = (name: string, seen: Set<string>): void => {
        if (seen.has(name)) return;
        const pkgPath = path.join(srcModules, name, 'package.json');
        if (!fs.existsSync(pkgPath)) return;
        seen.add(name);
        let pkg: { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
        try {
          pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        } catch {
          return;
        }
        const deps = { ...(pkg.dependencies || {}), ...(pkg.optionalDependencies || {}) };
        for (const dep of Object.keys(deps)) collect(dep, seen);
      };

      const toCopy = new Set<string>();
      for (const mod of externalModules) collect(mod, toCopy);

      for (const mod of toCopy) {
        const src = path.join(srcModules, mod);
        const dest = path.join(nodeModulesPath, mod);
        if (fs.existsSync(src) && !fs.existsSync(dest)) {
          fs.cpSync(src, dest, { recursive: true });
        }
      }
    },
  },
  makers: [
    new MakerZIP({}, ['darwin', 'win32']),
  ],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new VitePlugin({
      build: [
        {
          entry: 'src/main/index.ts',
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: 'src/preload/preload.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
        {
          entry: 'src/preload/docs-preload.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
        {
          name: 'docs_window',
          config: 'vite.docs-renderer.config.ts',
        },
      ],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
