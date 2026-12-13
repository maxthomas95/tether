// Invoked only by installer-trial.ps1 in a disposable Windows account.
// Deliberately use the account's real default Electron profile across versions.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const [, , exe, mode, setup] = process.argv;
assert.match(process.env.USERNAME, /^TetherCI[a-f0-9]{8}$/i);
const data = join(process.env.APPDATA, 'Tether', 'data.json');
const app = spawn(exe, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let endpoint;
app.stderr.on('data', chunk => { endpoint ??= /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.exec(chunk.toString())?.[1]; });
const deadline = Date.now() + 45_000;
async function until(get) {
  while (Date.now() < deadline && app.exitCode === null) {
    const value = await get();
    if (value) return value;
    await delay(150);
  }
  throw new Error('Installer profile check timed out, app exit ' + app.exitCode);
}
const browser = await chromium.connectOverCDP(await until(() => endpoint));
try {
  const page = await until(() => browser.contexts()[0]?.pages().find(candidate => candidate.url().startsWith('file:')));
  await page.getByRole('button', { name: 'Settings', exact: true }).waitFor({ state: 'attached' });
  if (mode === 'seed') {
    await page.evaluate(async () => {
      const config = window.electronAPI.config;
      await config.set('setupComplete', 'true');
      await config.set('updateCheckEnabled', 'false');
      await config.set('theme', 'nord');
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
  assert.equal(app.exitCode, null);
  const exited = once(app, 'exit');
  const cdp = await browser.newBrowserCDPSession();
  await cdp.send('Browser.close');
  const [code] = await exited;
  assert.equal(code, 0);
} finally {
  await browser.close().catch(() => {});
}
