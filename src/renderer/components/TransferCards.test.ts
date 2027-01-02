import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Transfer } from '../hooks/useAttachments';
import { TransferCards, formatSize } from './TransferCards';

const transfer: Transfer = {
  id: 't', sessionId: 's', phase: 'copying', subject: 'screenshot', target: 'devbox', sentBytes: 512 * 1024, totalBytes: 1024 * 1024,
};
const html = (change: Partial<Transfer>) =>
  renderToStaticMarkup(createElement(TransferCards, { transfers: [{ ...transfer, ...change }], onConfirm: vi.fn(), onCancel: vi.fn() }));

it('says what is copied, where to and how far it is', () => {
  const copying = html({});
  expect(copying).toContain('Copying screenshot to devbox');
  expect(copying).toContain('512 KB of 1.0 MB');
  expect(copying).toContain('aria-valuenow="50"');
  expect(copying).toContain('Cancel');
  expect(html({ sentBytes: 0, totalBytes: 0 })).toContain('aria-valuenow="0"');
});

it('asks with the size, and shows why a copy failed', () => {
  expect(html({ phase: 'confirm', totalBytes: 120 * 1024 * 1024 })).toContain('Copy 120 MB to devbox?');
  const failed = html({ phase: 'failed', error: 'The disk is full' });
  expect(failed).toContain('The disk is full');
  expect(failed).toContain('Dismiss');
});

it('formats sizes', () => {
  expect([10, 2048, 5.25 * 1024 ** 2, 3 * 1024 ** 3].map(formatSize)).toEqual(['1 KB', '2 KB', '5.3 MB', '3.0 GB']);
});
