import { describe, expect, it } from 'vitest';
import { grokRemoteUsageKey, splitGrokRemotePayload } from './remote-usage';

describe('splitGrokRemotePayload', () => {
  it('reads usage JSON and the effort sidecar', () => {
    expect(splitGrokRemotePayload('{"sessionId":"x"}\n__TETHER_GROK_EFFORT__\ngrok-4.7\nxhigh\n')).toEqual({
      usage: '{"sessionId":"x"}',
      effort: 'xhigh',
    });
  });

  it('treats a missing file as no payload', () => {
    expect(splitGrokRemotePayload('')).toBeNull();
  });
});

describe('grokRemoteUsageKey', () => {
  it('keeps the same conversation id apart on two hosts', () => {
    expect(grokRemoteUsageKey('ssh-a', '', '11111111-2222-4333-8444-555555555555'))
      .not.toBe(grokRemoteUsageKey('ssh-b', '', '11111111-2222-4333-8444-555555555555'));
  });
});
