import { expect, it, vi } from 'vitest';

const claude = vi.hoisted(() => ({ generate: vi.fn(async () => 'quip'), status: vi.fn(async () => ({ ready: true })) }));
vi.mock('../../claude/pip-comment-client', () => ({ generatePipClaudeComment: claude.generate, pipClaudeStatus: claude.status }));
vi.mock('./codex', () => ({ codexPipBackend: { id: 'codex' } }));

import { pipBackend } from './index';

it('maps each backend id to its implementation', () => {
  expect(pipBackend('codex').id).toBe('codex');
  expect(pipBackend('claude').id).toBe('claude');
});

it('passes the abort signal into Claude quip generation and status lookups through', async () => {
  const signal = new AbortController().signal;
  const request = { prompt: 'hi' } as unknown as Parameters<ReturnType<typeof pipBackend>['generate']>[0];
  await expect(pipBackend('claude').generate(request, signal)).resolves.toBe('quip');
  expect(claude.generate).toHaveBeenCalledWith({ prompt: 'hi', signal });
  await pipBackend('claude').status('cwd', signal);
  expect(claude.status).toHaveBeenCalledWith('cwd');
});
