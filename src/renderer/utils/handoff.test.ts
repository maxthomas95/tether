import { describe, expect, it } from 'vitest';
import type { SessionHandoffContext } from '../../shared/workflows';
import { buildHandoffPrompt, pickDefaultHandoffCli } from './handoff';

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
  baseCommit: '21d89c1abcdef',
  commitsSinceLaunch: 2,
  gitStatusShort: ' M src/app.ts\n A src/diff.ts',
  diffStat: 'src/app.ts (+12 -4)\nsrc/diff.ts (+90 -0)',
  lastReply: 'All unit tests pass.',
};

describe('handoff utils', () => {
  it('picks a different default CLI than the source', () => {
    expect(pickDefaultHandoffCli('claude')).toBe('codex');
    expect(pickDefaultHandoffCli('codex')).toBe('claude');
    expect(pickDefaultHandoffCli('antigravity')).toBe('claude');
  });

  it('builds a clean reviewable prompt honoring every opt-in toggle', () => {
    const full = buildHandoffPrompt(sampleContext, {
      includeGitStatus: true,
      includeLastReply: true,
      includeDiffStat: true,
      note: 'Review the diff for security issues.',
    });
    expect(full).toContain('Review the diff for security issues.');
    expect(full).toContain('Branch: feat/wave4 · Base: 21d89c1 · 2 commits since launch');
    expect(full).toContain('All unit tests pass.');
    expect(full).toContain('src/diff.ts (+90 -0)');

    const minimal = buildHandoffPrompt(sampleContext, {
      includeGitStatus: false,
      includeLastReply: false,
      includeDiffStat: false,
      note: '',
    });
    expect(minimal).toBe('');
  });
});
