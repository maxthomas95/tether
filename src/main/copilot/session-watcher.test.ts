import { expect, it, vi } from 'vitest';
vi.mock('./transcripts', () => ({
  listCopilotSessionDirs: vi.fn(() => [{ id: 'other-cwd' }, { id: 'unclassified-yet' }]),
  listCopilotTranscripts: vi.fn(() => []),
}));
vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));
vi.mock('../session/detect-new-session', () => ({ detectNewSession: vi.fn(() => 'handle'), makeReleaseClaim: () => vi.fn() }));
import { detectNewSession } from '../session/detect-new-session';
import { listCopilotTranscripts } from './transcripts';
import { detectNewCopilotSession } from './session-watcher';

it('treats every existing session dir as old, whatever its cwd, and polls the session cwd', () => {
  expect(detectNewCopilotSession({ workingDir: 'project' })).toBe('handle');
  const options = vi.mocked(detectNewSession).mock.calls[0][0];
  // workspace.yaml lands after the dir does, so the snapshot covers every dir, not just this cwd's.
  expect(options).toMatchObject({ preexistingIds: ['other-cwd', 'unclassified-yet'], logLabel: 'copilot' });
  options.list();
  expect(listCopilotTranscripts).toHaveBeenLastCalledWith('project', Number.MAX_SAFE_INTEGER);
});
