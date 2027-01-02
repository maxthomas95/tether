import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const VIRTUAL_ID = 'virtual:remote-probe';
const RESOLVED_ID = '\0virtual:remote-probe';
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROBE_DIR = path.resolve(THIS_DIR, '../src/main/usage/probe-src');
const PROBE_ENTRY = path.join(PROBE_DIR, 'entry.ts');

const NODE_BUILTINS = [
  'fs',
  'path',
  'os',
  'crypto',
  'child_process',
  'node:fs',
  'node:path',
  'node:os',
  'node:crypto',
  'node:child_process',
  'node:sqlite',
];

const CLASSIC_BUILTINS = new Set(['fs', 'path', 'os', 'crypto', 'child_process']);

/**
 * Normalize `require("node:fs")` -> `require("fs")` so the bundled probe runs
 * on older remote Node installations and inside test VM sandboxes that expose
 * classic Node core names. `node:sqlite` keeps its `node:` prefix because Node
 * requires it.
 */
function normalizeBuiltinRequires(code) {
  return code.replaceAll(/require\((['"])node:([a-z_]+)\1\)/g, (match, quote, name) => (
    CLASSIC_BUILTINS.has(name) ? `require(${quote}${name}${quote})` : match
  ));
}

export async function bundleRemoteProbe() {
  const bundle = await rolldown({
    input: PROBE_ENTRY,
    external: NODE_BUILTINS,
    platform: 'node',
  });
  try {
    const { output } = await bundle.generate({
      format: 'cjs',
      minify: true,
    });
    const chunk = output.find(item => item.type === 'chunk');
    if (!chunk) throw new Error('Failed to bundle remote probe');
    const body = normalizeBuiltinRequires(chunk.code.trim());
    return `(() => {\n${body}\n})();`;
  } finally {
    await bundle.close();
  }
}

/**
 * Vite plugin that compiles `src/main/usage/probe-src/entry.ts` into the
 * `virtual:remote-probe` string export for both Electron main builds and Vitest.
 */
export function remoteProbePlugin() {
  let cachedCode = null;
  return {
    name: 'tether-remote-probe',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
      return null;
    },
    async load(id) {
      if (id !== RESOLVED_ID) return null;
      cachedCode ??= await bundleRemoteProbe();
      return `export const REMOTE_USAGE_PROBE = ${JSON.stringify(cachedCode)};`;
    },
    handleHotUpdate({ file }) {
      if (file.startsWith(PROBE_DIR)) cachedCode = null;
    },
  };
}
