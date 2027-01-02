import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  claudeExists: vi.fn(() => true),
  claudeList: vi.fn(() => [{ id: 'c1', mtime: '', preview: 'claude' }]),
  codexExists: vi.fn(() => true),
  codexList: vi.fn(() => [{ id: 'x1', mtime: '', preview: 'codex' }]),
  codexDetect: vi.fn(() => ({ cancel: vi.fn(), finalCheck: vi.fn(), promise: Promise.resolve(null) })),
  codexRelease: vi.fn(),
  grokExists: vi.fn(() => true),
  grokList: vi.fn(() => [{ id: 'g1', mtime: '', preview: 'grok' }]),
  antigravityExists: vi.fn(() => true),
  antigravityList: vi.fn(() => [{ id: 'a1', mtime: '', preview: 'agy' }]),
  antigravityDetect: vi.fn(() => ({ cancel: vi.fn(), finalCheck: vi.fn(), promise: Promise.resolve(null) })),
  antigravityRelease: vi.fn(),
  opencodeExists: vi.fn(async () => true),
  opencodeList: vi.fn(async () => [{ id: 'o1', mtime: '', preview: 'oc' }]),
  opencodeDetect: vi.fn(() => ({ cancel: vi.fn(), finalCheck: vi.fn(), promise: Promise.resolve(null) })),
  opencodeRelease: vi.fn(),
  copilotExists: vi.fn(() => true),
  copilotList: vi.fn(() => [{ id: 'p1', mtime: '', preview: 'cp' }]),
  copilotDetect: vi.fn(() => ({ cancel: vi.fn(), finalCheck: vi.fn(), promise: Promise.resolve(null) })),
  copilotRelease: vi.fn(),
}));

vi.mock('../claude/transcripts', () => ({ transcriptExists: mocks.claudeExists, listTranscripts: mocks.claudeList }));
vi.mock('../codex/transcripts', () => ({ codexTranscriptExists: mocks.codexExists, listCodexTranscripts: mocks.codexList }));
vi.mock('../codex/session-watcher', () => ({ detectNewCodexSession: mocks.codexDetect, releaseCodexSessionClaim: mocks.codexRelease }));
vi.mock('../grok/transcripts', () => ({ getGrokHome: () => '/grok-home', grokTranscriptExists: mocks.grokExists, listGrokTranscripts: mocks.grokList }));
vi.mock('../antigravity/transcripts', () => ({ antigravityTranscriptExists: mocks.antigravityExists, listAntigravityTranscripts: mocks.antigravityList }));
vi.mock('../antigravity/session-watcher', () => ({ detectNewAntigravitySession: mocks.antigravityDetect, releaseAntigravitySessionClaim: mocks.antigravityRelease }));
vi.mock('../opencode/transcripts', () => ({ opencodeTranscriptExists: mocks.opencodeExists, listOpencodeTranscripts: mocks.opencodeList }));
vi.mock('../opencode/session-watcher', () => ({ detectNewOpencodeSession: mocks.opencodeDetect, releaseOpencodeSessionClaim: mocks.opencodeRelease }));
vi.mock('../copilot/transcripts', () => ({ copilotTranscriptExists: mocks.copilotExists, listCopilotTranscripts: mocks.copilotList }));
vi.mock('../copilot/session-watcher', () => ({ detectNewCopilotSession: mocks.copilotDetect, releaseCopilotSessionClaim: mocks.copilotRelease }));

import { CLI_TOOL_REGISTRY, type CliToolId } from '../../shared/cli-tools';
import { getCliAdapter } from './adapters';

describe('getCliAdapter', () => {
  it('provides an adapter for every registered CLI tool', () => {
    for (const toolId of Object.keys(CLI_TOOL_REGISTRY) as CliToolId[]) {
      expect(getCliAdapter(toolId).id).toBe(toolId);
    }
  });

  it('delegates transcript existence, listing, detection, and claim cleanup per CLI', async () => {
    expect(await getCliAdapter('claude').transcriptExists?.('/repo', 'id-1', {})).toBe(true);
    expect(await getCliAdapter('grok').transcriptExists?.('/repo', 'id-2', {})).toBe(true);
    expect(mocks.grokExists).toHaveBeenCalledWith('/repo', 'id-2', '/grok-home');
    expect(await getCliAdapter('antigravity').listTranscripts?.('/repo')).toEqual([{ id: 'a1', mtime: '', preview: 'agy' }]);
    expect(await getCliAdapter('opencode').listTranscripts?.('/repo')).toEqual([{ id: 'o1', mtime: '', preview: 'oc' }]);

    expect(getCliAdapter('antigravity').detectNewSession?.({ workingDir: '/repo', env: {}, hookCapable: true })).toBeNull();
    expect(getCliAdapter('antigravity').detectNewSession?.({ workingDir: '/repo', env: {}, hookCapable: false })).not.toBeNull();

    getCliAdapter('antigravity').releaseSessionClaim?.('a1');
    expect(mocks.antigravityRelease).toHaveBeenCalledWith('a1');
    expect(getCliAdapter('custom').transcriptExists).toBeUndefined();
  });
});
