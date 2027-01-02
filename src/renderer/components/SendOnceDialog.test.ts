// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { click, createView } from './visibility.test-helper';
import { SendOnceDialog } from './SendOnceDialog';

let view: ReturnType<typeof createView>;
const sendInput = vi.fn();

const sessions: SessionInfo[] = [
  { id: 's-ready', environmentId: null, label: 'Ready Session', workingDir: '/a', state: 'idle', createdAt: '2027-01-01T00:00:00Z' },
  { id: 's-perm', environmentId: 'ssh-1', label: 'Blocked Session', workingDir: '/b', state: 'waiting', waitingReason: 'permission', createdAt: '2027-01-01T00:00:00Z' },
];
const environments: EnvironmentInfo[] = [
  { id: 'ssh-1', name: 'Prod VM', type: 'ssh', config: {}, envVars: {}, sessionCount: 1 },
];

beforeEach(() => {
  vi.useFakeTimers();
  view = createView();
  sendInput.mockReset();
  vi.stubGlobal('electronAPI', { session: { sendInput } });
});

afterEach(async () => {
  await view.dispose();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SendOnceDialog', () => {
  it('skips permission-blocked sessions and sends one-shot snippet only to ready sessions', async () => {
    const onClose = vi.fn();
    const onSent = vi.fn();
    await view.render(React.createElement(SendOnceDialog, { sessions, environments, onClose, onSent }));

    const snippetBtn = [...view.container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Run tests only')!;
    await click(snippetBtn);

    const sendBtn = [...view.container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Send to 1 session')!;
    await click(sendBtn);
    await vi.advanceTimersByTimeAsync(150);

    expect(sendInput).toHaveBeenCalledWith('s-ready', 'Run the test suite and report any failures without modifying code.');
    expect(sendInput).toHaveBeenCalledWith('s-ready', '\r');
    expect(sendInput).not.toHaveBeenCalledWith('s-perm', expect.anything());
    expect(onSent).toHaveBeenCalledWith(1);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
