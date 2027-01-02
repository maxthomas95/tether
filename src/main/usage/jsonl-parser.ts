import * as fs from 'node:fs';
import { calculateMessageCost, getModelPricingBasis } from './model-pricing';
import type { UsagePricingBasis } from '../../shared/types';

export interface ParsedMessage {
  model: string;
  pricingBasis: UsagePricingBasis;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cacheCreation5m: number;
  cacheCreation1h: number;
  cacheReadTokens: number;
  timestamp: string;
  cost: number;
  /** More tokens for a message that was already counted, not a new message. */
  continuation?: boolean;
}

interface ClaudeTokenCounts {
  inputTokens: number;
  outputTokens: number;
  cacheCreation5m: number;
  cacheCreation1h: number;
  cacheReadTokens: number;
}

/** The last message counted, so the next read recognises the rest of its lines. */
export interface ClaudeMessageCheckpoint extends ClaudeTokenCounts {
  id: string;
}

export interface ParseResult {
  messages: ParsedMessage[];
  newByteOffset: number;
  lastMessage: ClaudeMessageCheckpoint | null;
}

interface JsonlUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation?: {
    ephemeral_5m_input_tokens?: number;
    ephemeral_1h_input_tokens?: number;
  };
}

interface JsonlEntry {
  type?: string;
  message?: {
    id?: string;
    model?: string;
    usage?: JsonlUsage;
  };
  timestamp?: string;
}

/**
 * Incrementally parse a Claude Code JSONL transcript file starting from
 * a byte offset. Only extracts token usage from assistant messages.
 * Returns parsed messages, and the byte offset and last message for the next call.
 */
export function parseJsonlFile(
  filePath: string,
  startOffset: number,
  priorMessage: ClaudeMessageCheckpoint | null = null,
): ParseResult {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const fileSize = stat.size;

    const effectiveStartOffset = fileSize < startOffset ? 0 : startOffset;
    const prior = effectiveStartOffset === startOffset ? priorMessage : null;

    if (fileSize <= effectiveStartOffset) {
      return { messages: [], newByteOffset: effectiveStartOffset, lastMessage: prior };
    }

    const readLength = fileSize - effectiveStartOffset;
    const buf = Buffer.alloc(readLength);
    const bytesRead = fs.readSync(fd, buf, 0, readLength, effectiveStartOffset);
    const text = buf.slice(0, bytesRead).toString('utf-8');

    return parseClaudeUsageText(text, effectiveStartOffset, prior);
  } catch (err) {
    // File doesn't exist or is unreadable — return empty
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { messages: [], newByteOffset: 0, lastMessage: null };
    }
    throw err;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

function tokenCounts(usage: JsonlUsage): ClaudeTokenCounts {
  // Cache creation breakdown: prefer granular 5m/1h split. If the
  // breakdown is missing, Claude reports the common 5-minute cache-write
  // field as a flat `cache_creation_input_tokens` value.
  const split = usage.cache_creation;
  return {
    inputTokens: usage.input_tokens || 0,
    outputTokens: usage.output_tokens || 0,
    cacheCreation5m: (split ? split.ephemeral_5m_input_tokens : usage.cache_creation_input_tokens) || 0,
    cacheCreation1h: split?.ephemeral_1h_input_tokens || 0,
    cacheReadTokens: usage.cache_read_input_tokens || 0,
  };
}

/** What `next` adds to a message already counted as `counted`. Counters only grow. */
function addedCounts(counted: ClaudeTokenCounts, next: ClaudeTokenCounts): ClaudeTokenCounts {
  return {
    inputTokens: Math.max(0, next.inputTokens - counted.inputTokens),
    outputTokens: Math.max(0, next.outputTokens - counted.outputTokens),
    cacheCreation5m: Math.max(0, next.cacheCreation5m - counted.cacheCreation5m),
    cacheCreation1h: Math.max(0, next.cacheCreation1h - counted.cacheCreation1h),
    cacheReadTokens: Math.max(0, next.cacheReadTokens - counted.cacheReadTokens),
  };
}

function sumCounts(a: ClaudeTokenCounts, b: ClaudeTokenCounts): ClaudeTokenCounts {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheCreation5m: a.cacheCreation5m + b.cacheCreation5m,
    cacheCreation1h: a.cacheCreation1h + b.cacheCreation1h,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  };
}

function isEmptyCounts(counts: ClaudeTokenCounts): boolean {
  return Object.values(counts).every(value => value === 0);
}

/**
 * Parse complete transcript records without requiring a local file.
 *
 * Claude Code writes one line per content block (thinking, text, each tool
 * call), and every line repeats the usage of the whole API message. Usage is
 * therefore counted once per message id, never once per line.
 */
export function parseClaudeUsageText(
  text: string,
  startOffset = 0,
  priorMessage: ClaudeMessageCheckpoint | null = null,
): ParseResult {
  // Handle partial last line — if text doesn't end with \n, the last
  // line is incomplete (file still being written). Discard it and set
  // offset to retry on the next parse.
  let usableText = text;
  let consumedBytes = Buffer.byteLength(text, 'utf8');

  if (text.length > 0 && !text.endsWith('\n')) {
    const lastNewline = text.lastIndexOf('\n');
    if (lastNewline === -1) {
      // Entire chunk is a partial line — nothing to parse yet
      return { messages: [], newByteOffset: startOffset, lastMessage: priorMessage };
    }
    usableText = text.slice(0, lastNewline + 1);
    consumedBytes = Buffer.byteLength(usableText, 'utf-8');
  }

  const messages: ParsedMessage[] = [];
  const counted = new Map<string, ClaudeTokenCounts>();
  if (priorMessage) counted.set(priorMessage.id, priorMessage);
  let lastMessage = priorMessage;

  for (const line of usableText.split('\n')) {
    if (!line.startsWith('{')) continue;

    let entry: JsonlEntry;
    try { entry = JSON.parse(line); } catch { continue; }

    if (entry.type !== 'assistant') continue;
    const usage = entry.message?.usage;
    if (!usage) continue;

    let counts = tokenCounts(usage);
    const id = entry.message?.id;
    const before = id ? counted.get(id) : undefined;
    if (before) counts = addedCounts(before, counts);
    if (id) {
      const total = before ? sumCounts(before, counts) : counts;
      counted.set(id, total);
      lastMessage = { id, ...total };
    }
    if (before && isEmptyCounts(counts)) continue;

    const model = entry.message?.model || 'unknown';
    messages.push({
      model,
      pricingBasis: getModelPricingBasis(model),
      ...counts,
      timestamp: entry.timestamp || new Date().toISOString(),
      cost: calculateMessageCost(
        model, counts.inputTokens, counts.outputTokens,
        counts.cacheCreation5m, counts.cacheCreation1h, counts.cacheReadTokens,
      ),
      ...(before ? { continuation: true } : {}),
    });
  }

  return {
    messages,
    newByteOffset: startOffset + consumedBytes,
    lastMessage,
  };
}
