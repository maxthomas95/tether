import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseJsonlFile } from './jsonl-parser';

let tmpDir = '';

function writeJsonl(lines: unknown[]): string {
  const file = path.join(tmpDir, 'session.jsonl');
  fs.writeFileSync(file, lines.map(line => JSON.stringify(line)).join('\n') + '\n');
  return file;
}

describe('parseJsonlFile', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-jsonl-'));
  });

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('treats flat cache_creation_input_tokens as 5-minute cache creation', () => {
    const file = writeJsonl([{
      type: 'assistant',
      timestamp: '2026-01-01T00:00:00.000Z',
      message: {
        model: 'claude-sonnet-4-20250514',
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_creation_input_tokens: 100,
          cache_read_input_tokens: 7,
        },
      },
    }]);

    const result = parseJsonlFile(file, 0);
    expect(result.messages[0]).toMatchObject({
      cacheCreation5m: 100,
      cacheCreation1h: 0,
      cacheReadTokens: 7,
    });
  });

  it('keeps explicit 5-minute and 1-hour cache creation buckets separate', () => {
    const file = writeJsonl([{
      type: 'assistant',
      timestamp: '2026-01-01T00:00:00.000Z',
      message: {
        model: 'claude-sonnet-4-20250514',
        usage: {
          cache_creation: {
            ephemeral_5m_input_tokens: 25,
            ephemeral_1h_input_tokens: 50,
          },
        },
      },
    }]);

    const result = parseJsonlFile(file, 0);
    expect(result.messages[0]).toMatchObject({
      cacheCreation5m: 25,
      cacheCreation1h: 50,
    });
  });

  describe('messages written as several lines', () => {
    const line = (id: string | undefined, output: number, extra: Record<string, unknown> = {}) => ({
      type: 'assistant',
      timestamp: '2026-12-30T10:00:00.000Z',
      message: {
        id, model: 'claude-sonnet-4-20250514',
        usage: { input_tokens: 2, output_tokens: output, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50, ...extra },
      },
    });

    it('counts a message once however many lines repeat its usage', () => {
      const result = parseJsonlFile(writeJsonl([line('msg_1', 40), line('msg_1', 40), line('msg_1', 40), line('msg_2', 9)]), 0);

      expect(result.messages.map(m => [m.outputTokens, m.cacheReadTokens])).toEqual([[40, 1000], [9, 1000]]);
      expect(result.lastMessage).toMatchObject({ id: 'msg_2', outputTokens: 9 });
    });

    it('adds only the difference when a later line reports more', () => {
      const { messages } = parseJsonlFile(writeJsonl([line('msg_1', 1), line('msg_1', 40)]), 0);

      expect(messages).toHaveLength(2);
      expect(messages[1]).toMatchObject({ outputTokens: 39, inputTokens: 0, cacheReadTokens: 0, cacheCreation5m: 0, continuation: true });
      expect(messages[0].continuation).toBeUndefined();
    });

    it('never subtracts when a later line reports less', () => {
      const { messages, lastMessage } = parseJsonlFile(writeJsonl([line('msg_1', 40), line('msg_1', 3)]), 0);

      expect(messages.map(m => m.outputTokens)).toEqual([40]);
      expect(lastMessage?.outputTokens).toBe(40);
    });

    it('recognises a message whose lines fall in separate reads', () => {
      const file = writeJsonl([line('msg_1', 40)]);
      const first = parseJsonlFile(file, 0);
      fs.appendFileSync(file, `${JSON.stringify(line('msg_1', 40))}\n${JSON.stringify(line('msg_2', 5))}\n`);
      const second = parseJsonlFile(file, first.newByteOffset, first.lastMessage);

      expect(second.messages.map(m => m.outputTokens)).toEqual([5]);
      expect(parseJsonlFile(file, second.newByteOffset, second.lastMessage)).toEqual({
        messages: [], newByteOffset: second.newByteOffset, lastMessage: second.lastMessage,
      });
    });

    it('counts lines without a message id separately', () => {
      expect(parseJsonlFile(writeJsonl([line(undefined, 4), line(undefined, 4)]), 0).messages).toHaveLength(2);
    });
  });

  it('re-parses from zero when the stored offset is beyond the current file size', () => {
    const file = writeJsonl([{
      type: 'assistant',
      timestamp: '2026-01-01T00:00:00.000Z',
      message: {
        model: 'claude-sonnet-4-20250514',
        usage: { input_tokens: 1 },
      },
    }]);

    const result = parseJsonlFile(file, 10_000);
    expect(result.messages).toHaveLength(1);
    expect(result.newByteOffset).toBe(fs.statSync(file).size);
  });
});

