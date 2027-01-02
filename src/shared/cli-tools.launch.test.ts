import { describe, expect, it } from 'vitest';
import { CLI_TOOL_REGISTRY, buildCliArgsForTool } from './cli-tools';

const id = '11111111-2222-4333-8444-555555555555';

it('lists the tools in the order the pickers show', () => {
  expect(Object.keys(CLI_TOOL_REGISTRY)).toEqual(['claude', 'codex', 'grok', 'antigravity', 'opencode', 'copilot', 'custom']);
});

describe('Grok launch arguments', () => {
  it('resumes a saved conversation, or starts one under the pinned id', () => {
    expect(buildCliArgsForTool('grok', [], { resumeToolSessionId: id, toolSessionId: id })).toEqual(['--resume', id]);
    expect(buildCliArgsForTool('grok', [], { toolSessionId: id })).toEqual(['--session-id', id]);
  });
});

describe('Antigravity launch arguments', () => {
  it('resumes a saved conversation, and never names a new one', () => {
    expect(buildCliArgsForTool('antigravity', ['--sandbox'], { resumeToolSessionId: id, toolSessionId: id })).toEqual(['--conversation', id, '--sandbox']);
    expect(buildCliArgsForTool('antigravity', ['--sandbox'], { toolSessionId: id })).toEqual(['--sandbox']);
  });
});
