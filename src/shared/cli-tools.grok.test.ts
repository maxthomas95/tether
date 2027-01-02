import { describe, expect, it } from 'vitest';
import { buildCliArgsForTool } from './cli-tools';

describe('Grok launch arguments', () => {
  const id = '11111111-2222-4333-8444-555555555555';

  it('resumes a saved conversation, or starts one under the pinned id', () => {
    expect(buildCliArgsForTool('grok', [], { resumeToolSessionId: id, toolSessionId: id })).toEqual(['--resume', id]);
    expect(buildCliArgsForTool('grok', [], { toolSessionId: id })).toEqual(['--session-id', id]);
  });
});
