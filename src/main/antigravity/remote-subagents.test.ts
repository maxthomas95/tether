import { describe, expect, it, vi } from 'vitest';
import { RemoteAntigravitySubagentReader, type RemoteAntigravitySubagentCaller } from './remote-subagents';

const PARENT_ID = '11111111-1111-4111-8111-111111111111';
const CHILD_ID = '22222222-2222-4222-8222-222222222222';

describe('RemoteAntigravitySubagentReader', () => {
  it('lists remote Antigravity subagents with clock skew adjustment and builds transcript digests', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({
        op: 'antigravity-subagents',
        status: 'ready',
        found: true,
        sqliteAvailable: true,
        now: 1_700_000_000_000,
        total: 1,
        agents: [{
          id: CHILD_ID,
          agentType: 'scout',
          description: 'Check logs',
          model: 'gemini-4-carbon-low',
          depth: 1,
          state: 'done',
          startedAt: '2026-12-01T10:00:00.000Z',
          lastActivityAt: '2026-12-01T10:00:30.000Z',
          tokens: { input: 200, output: 50, cacheRead: 100, cacheWrite: 0 },
        }],
      })
      .mockResolvedValueOnce({
        op: 'antigravity-subagent-transcript',
        status: 'ready',
        found: true,
        offset: 200,
        size: 200,
        more: false,
        text: [
          JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Check the logs' }),
          JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'All clear.' }),
        ].join('\n') + '\n',
      });
    const release = vi.fn();
    const reader = new RemoteAntigravitySubagentReader(
      { target: { environmentId: 'ssh-1', workspace: '', workingDir: '/repo' }, sessionId: PARENT_ID },
      () => ({ call, release }) as unknown as RemoteAntigravitySubagentCaller,
      () => 1_700_000_005_000,
    );

    const list = await reader.refresh();
    expect(list.total).toBe(1);
    expect(list.agents[0]).toMatchObject({
      source: 'antigravity-subagent',
      id: CHILD_ID,
      startedAt: '2026-12-01T10:00:05.000Z',
      lastActivityAt: '2026-12-01T10:00:35.000Z',
    });

    const transcript = await reader.transcript(list.agents[0]);
    expect(transcript).toMatchObject({ prompt: 'Check the logs', result: 'All clear.' });

    reader.close();
    expect(release).toHaveBeenCalledOnce();
  });
});
