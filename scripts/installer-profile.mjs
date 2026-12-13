// Invoked only by installer-trial.ps1 in a disposable Windows account.
// Deliberately use the account's real default Electron profile across versions.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const [, , mode, version] = process.argv;
const { USERNAME, LOCALAPPDATA, RUNNER_TEMP } = process.env;
assert.match(USERNAME, /^TetherCI[a-f0-9]{8}$/i);
assert.ok(['seed', 'verify', 'portable'].includes(mode));
assert.ok(version === '0.7.0' || version === '0.8.1');
const setup = join(import.meta.dirname, '..', 'Setup.exe');
const legacy = version === '0.7.0' ? 'app-0.7.0' : 'app-0.8.1';
const destination = version === '0.7.0'
  ? join(LOCALAPPDATA, 'Programs', 'Tether')
  : join(RUNNER_TEMP, USERNAME, 'Tools & SDKs \u03a9', 'Tether');
const exe = {
  seed: join(LOCALAPPDATA, 'tether', legacy, 'Tether.exe'),
  verify: join(destination, 'Tether.exe'),
  portable: join(import.meta.dirname, '..', 'portable', 'Tether.exe'),
}[mode];
const data = join(process.env.APPDATA, 'Tether', 'data.json');
const app = spawn(exe, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let endpoint;
app.stderr.on('data', chunk => { endpoint ??= /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.exec(chunk.toString())?.[1]; });
const deadline = Date.now() + 45_000;
async function until(get) {
  if (Date.now() >= deadline || app.exitCode !== null) {
    throw new Error('Installer profile check timed out, app exit ' + app.exitCode);
  }
  const value = get();
  if (value) return value;
  await delay(150);
  return until(get);
}
let browser;
try {
  browser = await chromium.connectOverCDP(await until(() => endpoint));
  const page = await until(() => browser.contexts()[0]?.pages().find(candidate => candidate.url().startsWith('file:')));
  await page.getByRole('button', { name: 'Settings', exact: true }).waitFor({ state: 'attached' });
  if (mode === 'seed') {
    await page.getByRole('button', { name: 'Skip Setup', exact: true }).click();
    await page.evaluate(async () => {
      const config = window.electronAPI.config;
      await config.set('setupComplete', 'true');
      await config.set('updateCheckEnabled', 'false');
      await config.set('theme', 'nord');
      await config.setDefaultCliFlagsForTool('claude', ['--verbose']);
      await config.setDefaultCliFlagsForTool('codex', ['--model trial']);
      await config.setDefaultCliFlagsForTool('opencode', ['--pure']);
      await config.set('installerTestSecret', 'synthetic-profile-check');
    });
    const saved = JSON.parse(readFileSync(data, 'utf8'));
    assert.match(saved.config.installerTestSecret, /^tether-safe:v1:/);
    const blocked = spawnSync(setup, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'],
      { windowsHide: true, timeout: 60_000 });
    assert.ifError(blocked.error);
    assert.notEqual(blocked.status, 0, 'setup must refuse to close a running app');
  }
  const values = await page.evaluate(async () => {
    const config = window.electronAPI.config;
    return Promise.all([config.get('theme'), config.get('installerTestSecret')]);
  });
  assert.deepEqual(values, ['nord', 'synthetic-profile-check']);
  const flags = await page.evaluate(() => window.electronAPI.config.getDefaultCliFlagsPerTool());
  assert.deepEqual(flags.claude, ['--verbose']);
  assert.deepEqual(flags.codex, ['--model trial']);
  assert.deepEqual(flags.opencode, ['--pure']);
  assert.equal(app.exitCode, null);
  const exited = once(app, 'exit');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Exit/ }).click();
  const [code] = await Promise.race([
    exited,
    delay(30_000, null, { ref: false }).then(() => { throw new Error('Trial app did not quit'); }),
  ]);
  assert.equal(code, 0);
  console.log('Passed profile check:', mode);
} finally {
  await browser?.close().catch(() => {});
  // Only our disposable child, and only after a failed check.
  if (app.exitCode === null) app.kill();
}
