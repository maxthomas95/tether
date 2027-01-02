// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvironmentHealthReport } from '../../shared/env-health';
import type { EnvironmentInfo } from '../../shared/types';
import { click, createView } from './visibility.test-helper';
import { EnvironmentHealthDialog } from './EnvironmentHealthDialog';

let view: ReturnType<typeof createView>;
const checkHealth = vi.fn();
const listWorkspaces = vi.fn();

const sshEnv: EnvironmentInfo = {
  id: 'ssh-1',
  name: 'Build VM',
  type: 'ssh',
  config: { host: 'vm.local' },
  envVars: {},
  sessionCount: 0,
};

const sampleReport: EnvironmentHealthReport = {
  environmentId: 'ssh-1',
  environmentName: 'Build VM',
  environmentType: 'ssh',
  checkedAt: '2027-01-02T00:00:00.000Z',
  latencyMs: 142,
  reachable: true,
  platform: 'linux',
  arch: 'x64',
  user: 'dev',
  nodeVersion: 'v22.14.0',
  sqliteAvailable: true,
  gitVersion: 'git version 2.47.0',
  hooksConfigured: false,
  clis: [
    { id: 'claude', displayName: 'Claude Code', binary: 'claude', found: true, version: '2.1.300', statusCapability: 'reported' },
    { id: 'antigravity', displayName: 'Antigravity CLI', binary: 'agy', found: true, version: '1.6.7', statusCapability: 'reported' },
    { id: 'codex', displayName: 'Codex CLI', binary: 'codex', found: false, statusCapability: 'reported' },
  ],
  notes: ['Remote CLI hooks are off; Claude, Codex, and Antigravity still report status directly via terminal OSC signals.'],
};

beforeEach(() => {
  view = createView();
  checkHealth.mockReset().mockResolvedValue(sampleReport);
  listWorkspaces.mockReset().mockResolvedValue([]);
  vi.stubGlobal('electronAPI', {
    environment: { checkHealth },
    coder: { listWorkspaces },
  });
});

afterEach(async () => {
  await view.dispose();
  vi.unstubAllGlobals();
});

describe('EnvironmentHealthDialog', () => {
  it('runs checkHealth on open, displays runtimes/CLIs, and re-tests on button click', async () => {
    await view.render(React.createElement(EnvironmentHealthDialog, { environment: sshEnv, onClose: vi.fn() }));
    await vi.waitFor(() => expect(view.container.textContent).toContain('Reachable'));
    expect(checkHealth).toHaveBeenCalledWith('ssh-1', undefined);
    expect(view.container.textContent).toContain('v22.14.0');
    expect(view.container.textContent).toContain('Antigravity CLI');
    expect(view.container.textContent).toContain('1.6.7');

    const retest = [...view.container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Re-test')!;
    await click(retest);
    expect(checkHealth).toHaveBeenCalledTimes(2);
  });
});
