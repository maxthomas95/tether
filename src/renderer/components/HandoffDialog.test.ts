// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionHandoffContext } from '../../shared/workflows';
import { click, createView } from './visibility.test-helper';
import { HandoffDialog } from './HandoffDialog';

let view: ReturnType<typeof createView>;
const getHandoffContext = vi.fn();
const writeText = vi.fn();

const sampleContext: SessionHandoffContext = {
  sessionId: 's1',
  label: 'tether',
  cliTool: 'antigravity',
  environmentId: null,
  environmentName: 'Local',
  environmentType: 'local',
  workingDir: 'C:/repo/tether',
  isGitRepo: true,
  gitBranch: 'feat/wave4',
  baseCommit: '21d89c1',
  commitsSinceLaunch: 1,
  gitStatusShort: ' M src/a.ts',
  diffStat: 'src/a.ts (+10 -2)',
  lastReply: 'Ready for review.',
};

beforeEach(() => {
  view = createView();
  getHandoffContext.mockReset().mockResolvedValue(sampleContext);
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('electronAPI', {
    session: { getHandoffContext },
    clipboard: { writeText },
  });
});

afterEach(async () => {
  await view.dispose();
  vi.unstubAllGlobals();
});

describe('HandoffDialog', () => {
  it('loads handoff context, builds a preview, and calls onLaunch with the assembled prompt', async () => {
    const onLaunch = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    await view.render(React.createElement(HandoffDialog, {
      sessionId: 's1',
      sessionLabel: 'tether',
      sourceCli: 'antigravity',
      onLaunch,
      onClose,
    }));
    await vi.waitFor(() => expect(view.container.textContent).toContain('Ready for review.'));

    const launchBtn = [...view.container.querySelectorAll<HTMLButtonElement>('button')]
      .find(b => b.textContent === 'Launch & paste prompt')!;
    await click(launchBtn);

    expect(onLaunch).toHaveBeenCalledWith(expect.objectContaining({
      sourceSessionId: 's1',
      targetCli: 'claude',
      workingDir: 'C:/repo/tether',
      openSplit: true,
      prompt: expect.stringContaining('Ready for review.'),
    }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
