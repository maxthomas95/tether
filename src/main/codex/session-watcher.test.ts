import { expect, it, vi } from 'vitest';
vi.mock('./transcripts', () => ({ listCodexTranscripts: vi.fn(() => [{ id: 'old-1' }, { id: 'old-2' }]) }));
vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));
vi.mock('../session/detect-new-session', () => ({ detectNewSession: vi.fn(() => 'handle'), makeReleaseClaim: () => vi.fn() }));
import { detectNewSession } from '../session/detect-new-session';
import { listCodexTranscripts } from './transcripts';
import { detectNewCodexSession } from './session-watcher';

it('ignores transcripts that already existed in the directory and polls that directory', () => {
  expect(detectNewCodexSession({ workingDir: 'project', pollIntervalMs: 50, timeoutMs: 1000 })).toBe('handle');
  const options = vi.mocked(detectNewSession).mock.calls[0][0];
  expect(options).toMatchObject({ preexistingIds: ['old-1', 'old-2'], pollIntervalMs: 50, timeoutMs: 1000, logLabel: 'codex', logContext: { workingDir: 'project' } });
  options.list();
  expect(listCodexTranscripts).toHaveBeenLastCalledWith('project', Number.MAX_SAFE_INTEGER);
});
