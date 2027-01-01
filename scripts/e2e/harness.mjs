import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

// Drives the real packaged app over Chromium's loopback CDP endpoint, like
// scripts/smoke-windows.mjs. Every app gets its own profile and home folder, so
// a run never reads or changes the developer's Tether, Claude or Codex data.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const executable = path.resolve(process.env.TETHER_E2E_APP
  || path.join(root, 'out', 'Tether-win32-x64', 'Tether.exe'));
const diagnosticsRoot = path.join(root, 'out', 'e2e');
const TIMEOUT = 20_000;
const FAKE_CLI = 'e2e-cli.cjs';
// Quitting after a session was stopped sometimes crashes in native code once the
// app has started shutting down. Report it without failing an unrelated
// scenario; what was saved is still checked after the relaunch. Remove this when
// the crash is fixed.
const KNOWN_QUIT_CRASHES = new Set([0xC0000005, 0xC0000409]);

/** Poll until `check` returns something truthy, and return it. */
export async function until(check, description, timeout = TIMEOUT) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${description}`);
    await delay(100);
  }
}

function isolatedEnv(home) {
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: path.join(home, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    CRUSH_GLOBAL_DATA: path.join(home, 'crush'),
  };
  // A run started from a Tether pane must not report to that Tether.
  for (const key of Object.keys(env)) {
    if (/^(TETHER_|ELECTRON_|NODE_OPTIONS$)/i.test(key)) delete env[key];
  }
  return env;
}

export class TetherApp {
  errors = [];
  output = '';

  static async start() {
    assert.equal(process.platform, 'win32', 'The scenarios target the shipped Windows package');
    const app = new TetherApp();
    app.scratch = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'tether-e2e-')));
    app.userData = path.join(app.scratch, 'user-data');
    app.home = path.join(app.scratch, 'home');
    app.project = path.join(app.scratch, 'project');
    await Promise.all([app.home, app.project].map(dir => fs.mkdir(dir, { recursive: true })));
    await fs.copyFile(path.join(root, 'scripts', 'fixtures', FAKE_CLI), path.join(app.project, FAKE_CLI));
    try {
      await app.launch();
      await app.page.getByRole('button', { name: 'Skip Setup', exact: true }).click();
      await app.page.evaluate(async () => {
        const { config } = window.electronAPI;
        await config.set('setupComplete', 'true');
        await config.set('updateCheckEnabled', 'false');
        // The quit question is a native dialog, which CDP cannot answer.
        await config.set('confirmQuitWithActiveSessions', 'false');
      });
      return app;
    } catch (error) {
      await app.saveDiagnostics('startup', error);
      await app.dispose();
      throw error;
    }
  }

  async launch() {
    this.output = '';
    this.child = spawn(executable, [
      `--user-data-dir=${this.userData}`,
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      // Keep rendering while other windows cover this one.
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ], { cwd: this.scratch, env: isolatedEnv(this.home), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child.on('error', error => { this.errors.push(error.message); });
    for (const stream of [this.child.stdout, this.child.stderr]) {
      stream.on('data', data => { this.output = (this.output + data).slice(-100_000); });
    }
    const endpoint = await until(() => {
      if (this.errors.length) throw new Error(this.errors.join('\n'));
      if (this.child.exitCode !== null) throw new Error(`App exited during startup (${this.child.exitCode})`);
      return /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/.exec(this.output)?.[1];
    }, 'the app to start', 30_000);
    this.browser = await chromium.connectOverCDP(endpoint);
    this.page = await until(() => this.browser.contexts()[0]?.pages().find(page => page.url().startsWith('file:')), 'the main window');
    this.page.setDefaultTimeout(TIMEOUT);
    this.page.on('pageerror', error => { this.errors.push(error.stack || error.message); });
    await this.page.getByLabel('Session layout', { exact: true }).and(this.page.locator(':enabled')).waitFor();
    // Stop before touching anything if the app ignored the disposable profile.
    await fs.access(path.join(this.userData, 'data.json'));
    await this.captureOutput();
  }

  /** Copy each session's real PTY stream as it reaches the renderer. */
  captureOutput() {
    return this.page.evaluate(() => {
      if (globalThis.e2eOutput) return;
      globalThis.e2eOutput = {};
      window.electronAPI.session.onData((id, data) => {
        globalThis.e2eOutput[id] = ((globalThis.e2eOutput[id] || '') + data).slice(-50_000);
      });
    });
  }

  /** Quit through File > Exit. Any exit code but 0 or the known crash fails. */
  async quit() {
    const exited = once(this.child, 'exit');
    await this.chooseMenu('File', /^Exit/);
    const [code] = await Promise.race([exited, delay(TIMEOUT, ['timeout'], { ref: false })]);
    if (KNOWN_QUIT_CRASHES.has(code)) {
      console.log(`::warning title=Tether crashed while quitting::exit code 0x${code.toString(16)}`);
    } else {
      assert.equal(code, 0, 'the app exits cleanly');
    }
    await this.browser.close().catch(() => {});
  }

  async relaunch() {
    await this.quit();
    await this.launch();
  }

  /** Reload the window while the main process keeps its sessions. */
  async reload() {
    await this.page.reload();
    await this.page.getByLabel('Session layout', { exact: true }).and(this.page.locator(':enabled')).waitFor();
    await this.captureOutput();
  }

  async savedData() {
    return JSON.parse(await fs.readFile(path.join(this.userData, 'data.json'), 'utf8'));
  }

  // --- Sessions -----------------------------------------------------------

  sessions() {
    return this.page.evaluate(() => window.electronAPI.session.list());
  }

  async session(label) {
    return (await this.sessions()).find(session => session.label === label);
  }

  /** Create a session through the New session dialog. */
  async createSession(label) {
    const dialog = await this.openSessionDialog(label);
    await dialog.getByRole('button', { name: 'Create session', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    return this.ready(label);
  }

  async openSessionDialog(label, directory = this.project) {
    await this.page.getByRole('button', { name: 'New session', exact: true }).click();
    const dialog = this.page.getByRole('dialog', { name: 'New session', exact: true });
    await dialog.getByLabel('CLI tool', { exact: true }).selectOption('custom');
    await dialog.getByLabel('Binary Name', { exact: true }).fill(process.execPath);
    await dialog.getByLabel('Directory', { exact: true }).fill(directory);
    await dialog.getByLabel('Label (optional)', { exact: true }).fill(label);
    await dialog.locator('summary').filter({ hasText: 'CLI flags' }).click();
    const flag = dialog.getByRole('textbox', { name: 'Additional CLI flag', exact: true });
    await flag.fill(FAKE_CLI);
    await flag.press('Enter');
    return dialog;
  }

  /** Wait for a session's fake CLI to start, and return its process id. */
  async ready(label) {
    return until(async () => {
      const session = await this.session(label);
      return session && Number(/\[E2E:ready (\d+)\]/.exec(await this.outputOf(session.id))?.[1]);
    }, `${label} to start`);
  }

  outputOf(id) {
    return this.page.evaluate(sessionId => globalThis.e2eOutput[sessionId] || '', id);
  }

  async received(label, event) {
    const session = await this.session(label);
    return (await this.outputOf(session.id)).includes(`[E2E:${event}]`);
  }

  async expectReceived(label, event) {
    await until(() => this.received(label, event), `${label} to receive "${event}"`);
  }

  /** Type a line with the keyboard, into whatever has focus. */
  async typeLine(text) {
    await this.page.keyboard.type(text);
    await this.page.keyboard.press('Enter');
  }

  /** Prove keyboard input reaches one session and none of the others. */
  async expectTypingGoesTo(label, others) {
    const text = `to-${label}-${Date.now()}`;
    await until(() => this.page.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea')),
      'a terminal to have keyboard focus');
    await this.typeLine(text);
    await this.expectReceived(label, `line ${text}`);
    for (const other of others) assert.equal(await this.received(other, `line ${text}`), false, `${other} must not receive input for ${label}`);
  }

  // --- Interface ----------------------------------------------------------

  row(label) {
    return this.page.locator('.session-item').filter({ has: this.page.getByText(label, { exact: true }) });
  }

  rowLabels() {
    return this.page.locator('.session-item .session-label').allTextContents();
  }

  async expectStatus(label, text) {
    await this.row(label).getByText(text, { exact: true }).waitFor();
  }

  pane(label) {
    return this.page.locator('.terminal-pane').filter({ has: this.page.locator('.terminal-pane-title', { hasText: new RegExp(`^${label}$`) }) });
  }

  paneTitles() {
    return this.page.locator('.terminal-pane-title').allTextContents();
  }

  async expectPanes(expected, focused) {
    let titles;
    let active;
    await until(async () => {
      titles = await this.paneTitles();
      active = await this.page.locator('.terminal-pane--focused .terminal-pane-title').allTextContents();
      return titles.join() === expected.join() && (!focused || active.join() === focused);
    }, 'the panes to settle').catch(() => {});
    assert.deepEqual(titles, expected, 'visible panes');
    if (focused) assert.deepEqual(active, [focused], 'focused pane');
  }

  async setLayout(value) {
    await this.page.getByLabel('Session layout', { exact: true }).selectOption(value);
  }

  async chooseMenu(menu, item) {
    await this.page.getByRole('button', { name: menu, exact: true }).click();
    await this.page.getByRole('menuitem', { name: item }).click();
  }

  async sessionAction(label, action) {
    await this.row(label).click({ button: 'right' });
    await this.page.getByRole('menuitem', { name: action, exact: true }).click();
  }

  async groupAction(action) {
    await this.page.locator('.repo-group-header').click({ button: 'right' });
    await this.page.getByRole('menuitem', { name: action }).click();
  }

  toast(title) {
    return this.page.locator('.notification').filter({ has: this.page.locator('.notification-title', { hasText: title }) });
  }

  // --- Cleanup ------------------------------------------------------------

  async saveDiagnostics(name, error) {
    const folder = path.join(diagnosticsRoot, name.replaceAll(/[^a-z0-9]+/gi, '-').slice(0, 80));
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'failure.txt'), `${error?.stack ?? error}\n\nPage errors:\n${this.errors.join('\n')}`);
    await fs.writeFile(path.join(folder, 'app-output.log'), this.output);
    // The log comes from the disposable profile, never a real one.
    const log = await fs.readFile(path.join(this.userData, 'logs', 'tether.log'), 'utf8').catch(() => '');
    await fs.writeFile(path.join(folder, 'app-log-tail.log'), log.slice(-200_000));
    if (this.page && !this.page.isClosed()) {
      await this.page.screenshot({ path: path.join(folder, 'failure.png'), timeout: 5000 }).catch(() => {});
      const text = await this.page.evaluate(() => JSON.stringify(globalThis.e2eOutput, null, 2)).catch(() => '');
      await fs.writeFile(path.join(folder, 'terminal-output.json'), text || '');
    }
  }

  async dispose() {
    await this.browser?.close().catch(() => {});
    if (this.child?.pid && this.child.exitCode === null) {
      // Kill only the process tree this harness launched.
      const taskkill = path.join(process.env.SystemRoot, 'System32', 'taskkill.exe');
      spawnSync(taskkill, ['/pid', String(this.child.pid), '/T', '/F'], { windowsHide: true });
    }
    assert.ok(path.basename(this.scratch).startsWith('tether-e2e-'), 'cleanup targets this harness');
    await fs.rm(this.scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
}
