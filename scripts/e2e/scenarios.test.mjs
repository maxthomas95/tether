import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { TetherApp, until } from './harness.mjs';

// Each scenario starts the packaged app with a fresh profile and uses it the
// way a person would. Name the behavior, not the component: when one fails,
// the title should say what stopped working.
function scenario(name, run) {
  test(name, { timeout: 150_000 }, async () => {
    const app = await TetherApp.start();
    try {
      await run(app);
      assert.deepEqual(app.errors, [], 'page errors');
    } catch (error) {
      await app.saveDiagnostics(name, error);
      throw error;
    } finally {
      await app.dispose();
    }
  });
}

scenario('selecting a hidden session leaves a maximized pane and moves typing with it', async app => {
  await app.setLayout('2');
  await app.createSession('alpha');
  await app.createSession('bravo');
  await app.expectPanes(['alpha', 'bravo'], 'bravo');

  await app.pane('alpha').getByRole('button', { name: 'Maximize pane' }).click();
  await app.expectPanes(['alpha'], 'alpha');
  await app.row('bravo').click();
  await app.expectPanes(['alpha', 'bravo'], 'bravo');
  await app.expectTypingGoesTo('bravo', ['alpha']);

  await app.pane('bravo').getByRole('button', { name: 'Maximize pane' }).click();
  await app.expectPanes(['bravo'], 'bravo');
  await app.page.keyboard.press('Control+ArrowDown');
  await app.expectPanes(['alpha', 'bravo'], 'alpha');
  await app.expectTypingGoesTo('alpha', ['bravo']);

  await app.pane('alpha').getByRole('button', { name: 'Maximize pane' }).click();
  await app.expectPanes(['alpha'], 'alpha');
  await app.pane('alpha').getByRole('button', { name: 'Restore panes' }).click();
  await app.expectPanes(['alpha', 'bravo'], 'alpha');
  await app.expectTypingGoesTo('alpha', ['bravo']);
});

scenario('Ctrl+number opens sessions in sidebar order, including one without a pane', async app => {
  await app.setLayout('1');
  for (const label of ['alpha', 'bravo', 'charlie']) await app.createSession(label);
  const order = await app.rowLabels();
  assert.deepEqual([...order].sort(), ['alpha', 'bravo', 'charlie']);
  for (const [index, label] of order.entries()) {
    await app.page.keyboard.press(`Control+${index + 1}`);
    await app.expectPanes([label]);
    await app.expectTypingGoesTo(label, order.filter(other => other !== label));
  }
});

scenario('a clean stop and a crash look different, and both can restart in place', async app => {
  await app.setLayout('2');
  await app.createSession('alpha');
  await app.createSession('bravo');
  await app.sessionAction('alpha', 'Stop');
  await app.pane('alpha').getByText('Session ended', { exact: true }).waitFor();
  await app.expectStatus('alpha', 'Stopped');

  await app.row('bravo').click();
  await app.expectTypingGoesTo('bravo', ['alpha']);
  await app.typeLine('exit 3');
  await app.pane('bravo').getByText('Session exited with an error', { exact: true }).waitFor();
  await app.expectStatus('bravo', 'Failed');
  await app.toast('Session failed: bravo').waitFor();
  assert.equal(await app.toast('Session failed: alpha').count(), 0, 'a clean stop is not reported as a failure');

  for (const label of ['alpha', 'bravo']) {
    await app.pane(label).getByRole('button', { name: 'Restart in this pane' }).click();
    await app.pane(label).locator('.dead-pane-overlay').waitFor({ state: 'detached' });
    await app.ready(label);
  }
  await app.expectPanes(['alpha', 'bravo']);
});

scenario('stopping a working session asks first, and Ctrl+W still reaches the CLI', async app => {
  await app.createSession('alpha');
  await app.expectTypingGoesTo('alpha', []);
  await app.page.keyboard.press('Control+W');
  await app.expectReceived('alpha', 'key 23');

  await app.typeLine('busy');
  await app.expectStatus('alpha', 'Working');
  const question = app.page.getByRole('dialog').filter({ hasText: 'Stop session?' });
  await app.page.keyboard.press('Control+Shift+W');
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  await question.waitFor({ state: 'detached' });
  await app.expectStatus('alpha', 'Working');

  await app.page.keyboard.press('Control+Shift+W');
  await question.getByRole('button', { name: 'Stop session', exact: true }).click();
  await app.expectStatus('alpha', 'Stopped');
});

scenario('a shortcut Tether uses does not also reach the CLI', async app => {
  await app.setLayout('2');
  await app.createSession('alpha');
  await app.expectTypingGoesTo('alpha', []);
  // Alone in the window, a pane shortcut has nowhere to go and belongs to the CLI.
  await app.page.keyboard.press('Alt+ArrowLeft');
  await app.expectReceived('alpha', 'key 27');
  await app.page.keyboard.press('Enter'); // Clears the rest of that key sequence.

  await app.createSession('bravo');
  await app.expectTypingGoesTo('bravo', ['alpha']);
  // The sidebar collapses to no width, and only its resize handle is removed.
  const sidebar = app.page.getByRole('separator', { name: 'Resize sidebar' });
  await app.page.keyboard.press('Control+B');
  await sidebar.waitFor({ state: 'detached' });
  await app.page.keyboard.press('Control+B');
  await sidebar.waitFor();
  await app.expectTypingGoesTo('bravo', ['alpha']);
  assert.equal(await app.received('bravo', 'key 2'), false, 'bravo must not receive Ctrl+B');

  await app.page.keyboard.press('Alt+ArrowLeft');
  await app.expectTypingGoesTo('alpha', ['bravo']);
  await app.page.keyboard.press('Control+ArrowDown');
  await app.expectTypingGoesTo('bravo', ['alpha']);
  assert.equal(await app.received('bravo', 'key 27'), false, 'bravo must not receive Alt+Left');
});

scenario('Restart all keeps every pane and sidebar place with new processes', async app => {
  await app.setLayout('2');
  const before = {};
  for (const label of ['alpha', 'bravo', 'charlie']) before[label] = await app.createSession(label);
  const order = await app.rowLabels();
  const panes = await app.paneTitles();
  assert.equal(panes.length, 2);

  await app.groupAction(/^Restart all/);
  await app.toast(/^Restarted 3 sessions/).waitFor();
  assert.deepEqual(await app.rowLabels(), order, 'sidebar order');
  await app.expectPanes(panes);
  assert.equal((await app.sessions()).length, 3, 'the old sessions are gone');
  for (const label of order) {
    assert.notEqual(await app.ready(label), before[label], `${label} runs in a new process`);
  }
  for (const pid of Object.values(before)) {
    await until(() => !isAlive(pid), `old process ${pid} to exit`);
  }
});

scenario('removed and cleared sessions come back with Undo', async app => {
  await app.createSession('alpha');
  await app.createSession('bravo');
  await app.sessionAction('alpha', 'Remove');
  await app.row('alpha').waitFor({ state: 'detached' });
  await app.toast('Removed alpha').getByRole('button', { name: 'Undo' }).click();
  await app.row('alpha').waitFor();
  await app.ready('alpha');

  await app.groupAction(/^Clear all/);
  await until(async () => (await app.sessions()).length === 0 && (await app.rowLabels()).length === 0, 'every session to be removed');
  await app.toast('Cleared 2 sessions').getByRole('button', { name: 'Undo' }).click();
  for (const label of ['alpha', 'bravo']) {
    await app.row(label).waitFor();
    await app.ready(label);
  }
});

scenario('a relaunch restores panes, names, and stopped and parked sessions', async app => {
  await app.setLayout('2');
  for (const label of ['alpha', 'bravo', 'charlie', 'delta']) await app.createSession(label);
  await app.sessionAction('charlie', 'Stop');
  await app.expectStatus('charlie', 'Stopped');
  await app.sessionAction('delta', 'Park session');
  await app.expectStatus('delta', 'Parked');
  await app.row('alpha').click();
  const panes = await app.paneTitles();
  await app.expectPanes(panes, 'alpha');

  // Quit right after the rename: the save must not be lost to its own delay.
  await app.row('bravo').click({ button: 'right' });
  await app.page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await app.page.getByLabel('Session name', { exact: true }).fill('renamed');
  await app.page.keyboard.press('Enter');
  await app.row('renamed').waitFor();
  await app.relaunch();

  await app.row('renamed').waitFor();
  assert.deepEqual((await app.rowLabels()).sort(), ['alpha', 'charlie', 'delta', 'renamed']);
  await app.expectPanes(panes.map(title => title === 'bravo' ? 'renamed' : title), 'alpha');
  await app.expectStatus('charlie', 'Stopped');
  await app.expectStatus('delta', 'Parked');
  await until(async () => (await app.session('alpha')).state !== 'starting', 'alpha to start');
  await app.row('alpha').click();
  await app.expectTypingGoesTo('alpha', ['renamed', 'charlie', 'delta']);
});

scenario('reloading the window reconnects to the same running processes', async app => {
  await app.setLayout('2');
  const before = [];
  for (const label of ['alpha', 'bravo']) {
    await app.createSession(label);
    before.push((await app.session(label)).id);
  }
  await app.row('alpha').click();
  await app.expectPanes(['alpha', 'bravo'], 'alpha');
  await app.reload();
  await app.expectPanes(['alpha', 'bravo'], 'alpha');
  assert.deepEqual((await app.sessions()).map(session => session.id).sort(), before.sort());
  await app.expectTypingGoesTo('alpha', ['bravo']);
});

scenario('broadcast reaches only the chosen sessions, not one that replaces a pane', async app => {
  await app.setLayout('2');
  for (const label of ['alpha', 'bravo', 'charlie']) await app.createSession(label);
  await app.row('alpha').click();
  const [first, second] = await app.paneTitles();
  const hidden = ['alpha', 'bravo', 'charlie'].find(label => label !== first && label !== second);
  for (const label of [first, second]) {
    await app.pane(label).getByRole('button', { name: /broadcast input/i }).click();
  }
  await app.pane(first).getByText('Broadcast to 2', { exact: true }).waitFor();
  await app.pane(first).locator('.terminal-pane-xterm').click();
  await app.typeLine('to-both');
  await app.expectReceived(first, 'line to-both');
  await app.expectReceived(second, 'line to-both');
  assert.equal(await app.received(hidden, 'line to-both'), false);

  // The newcomer takes the focused pane. It was never chosen.
  await app.row(hidden).click();
  await app.expectPanes([hidden, second], hidden);
  await app.expectTypingGoesTo(hidden, [first, second]);
  await app.row(second).click();
  await app.expectTypingGoesTo(second, [first, hidden]);
});

scenario('a failed launch keeps the New session dialog and its contents for a retry', async app => {
  const missing = path.join(app.project, 'missing');
  const dialog = await app.openSessionDialog('alpha', missing);
  await dialog.getByRole('button', { name: 'Create session', exact: true }).click();
  await app.toast('Failed to create session').waitFor();
  assert.equal(await dialog.isVisible(), true, 'the dialog stays open');
  assert.equal(await dialog.getByLabel('Label (optional)', { exact: true }).inputValue(), 'alpha');
  assert.equal(await dialog.getByLabel('Directory', { exact: true }).inputValue(), missing);

  await dialog.getByLabel('Directory', { exact: true }).fill(app.project);
  await dialog.getByRole('button', { name: 'Create session', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await app.ready('alpha');
});

scenario('settings and a dragged sidebar width survive a relaunch', async app => {
  await app.page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = app.page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('tab', { name: 'Appearance', exact: true }).click();
  await settings.getByRole('button', { name: 'Nord', exact: true }).click();
  await settings.getByRole('tab', { name: 'General', exact: true }).click();
  await settings.getByLabel('Confirm before quitting while sessions are working', { exact: true }).check();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await settings.waitFor({ state: 'hidden' });

  // Look these up each time: a relaunch replaces the page.
  const handle = () => app.page.getByRole('separator', { name: 'Resize sidebar', exact: true });
  const isResized = async () => await handle().getAttribute('aria-valuenow') === '350';
  const box = await handle().boundingBox();
  const y = box.y + box.height / 2;
  await app.page.mouse.move(box.x + box.width / 2, y);
  await app.page.mouse.down();
  await app.page.mouse.move(350, y, { steps: 5 });
  await app.page.mouse.up();
  await until(isResized, 'the sidebar to resize');
  await app.relaunch();

  assert.equal(await app.page.locator('html').getAttribute('data-theme'), 'nord');
  await until(isResized, 'the saved sidebar width');
  const { config } = await app.savedData();
  assert.equal(config.confirmQuitWithActiveSessions, 'true');
});

scenario('a moved Canvas panel is still there after a relaunch', async app => {
  await app.createSession('alpha');
  await app.createSession('bravo');
  await app.setLayout('canvas');
  const panel = label => app.page.locator('[data-canvas-panel]').filter({ has: app.page.locator('.terminal-pane-title', { hasText: label }) });
  await panel('alpha').waitFor();
  const before = await panel('alpha').boundingBox();
  const title = await panel('alpha').locator('.terminal-pane-title').boundingBox();
  const start = { x: title.x + title.width / 2, y: title.y + title.height / 2 };
  await app.page.mouse.move(start.x, start.y);
  await app.page.mouse.down();
  await app.page.mouse.move(start.x + 60, start.y + 45, { steps: 5 });
  await app.page.mouse.up();
  const moved = await panel('alpha').boundingBox();
  assert.ok(Math.abs(moved.x - before.x - 60) <= 2 && Math.abs(moved.y - before.y - 45) <= 2, 'the panel follows the pointer');

  await app.relaunch();
  await panel('bravo').waitFor();
  await until(async () => {
    const box = await panel('alpha').boundingBox();
    return box && Math.abs(box.x - moved.x) <= 2 && Math.abs(box.y - moved.y) <= 2;
  }, 'the panel to return to where it was left');
});

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
