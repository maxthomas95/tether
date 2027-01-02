// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LauncherItem } from '../utils/launcher';
import { Launcher } from './Launcher';

let container: HTMLDivElement;
let root: Root;
let opener: HTMLButtonElement;
let terminal: HTMLTextAreaElement;
let open: () => void;
const calls: string[] = [];

const item = (section: LauncherItem['section'], name: string, over: Partial<LauncherItem> = {}): LauncherItem => ({
  id: name, section, name, detail: '', hint: '', featured: true, fields: [{ key: 'name', text: name, weight: 1 }],
  run: () => { calls.push(`${name}, dialog ${container.querySelector('[role="dialog"]') ? 'open' : 'closed'}, focus ${document.activeElement === opener ? 'back' : 'elsewhere'}`); },
  ...over,
});

function Harness({ items }: { items: LauncherItem[] }) {
  const [isOpen, setOpen] = useState(false);
  open = () => setOpen(true);
  return createElement(Launcher, { isOpen, items, onClose: () => setOpen(false) });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLElement.prototype.scrollIntoView = () => {};
  calls.length = 0;
  opener = document.createElement('button');
  terminal = document.createElement('textarea');
  container = document.createElement('div');
  document.body.append(opener, terminal, container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  opener.remove(); terminal.remove(); container.remove();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
});

async function show(items: LauncherItem[]) {
  await act(async () => root.render(createElement(Harness, { items })));
  opener.focus();
  await act(async () => open());
}
const input = () => container.querySelector('input')!;
const options = () => [...container.querySelectorAll<HTMLElement>('[role="option"]')];
const selected = () => container.querySelector('[aria-selected="true"] .launcher-name')?.textContent;
const press = (key: string, shiftKey = false) => act(async () => { input().dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true })); });
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), text);
  input().dispatchEvent(new Event('input', { bubbles: true }));
});

it('hands focus to a chosen session without passing it back to the old one first', async () => {
  await show([item('sessions', 'Backend', { run: () => terminal.focus() })]);
  const openerFocus = vi.spyOn(opener, 'focus');
  await act(async () => options()[0].click());
  expect(document.activeElement).toBe(terminal);
  expect(openerFocus).not.toHaveBeenCalled();
});

it('closes and gives focus back before it runs anything else', async () => {
  await show([item('commands', 'Settings')]);
  await press('Enter');
  expect(calls).toEqual(['Settings, dialog closed, focus back']);
  await act(async () => open());
  await press('Escape');
  expect(document.activeElement).toBe(opener);
  expect(calls).toHaveLength(1);
});

it('moves through all sections with the arrow keys and starts at the best match after typing', async () => {
  await show([item('sessions', 'alpha'), item('projects', 'beta'), item('commands', 'gamma')]);
  expect([...container.querySelectorAll('.launcher-heading')].map(heading => heading.textContent)).toEqual(['Open sessions', 'Start a session in', 'Commands']);
  expect(selected()).toBe('alpha');
  await press('ArrowDown');
  await press('ArrowDown');
  expect(selected()).toBe('gamma');
  expect(input().getAttribute('aria-activedescendant')).toBe(container.querySelector('[aria-selected="true"]')!.id);
  await press('ArrowDown');
  expect(selected()).toBe('alpha');
  await press('ArrowUp');
  await type('bet');
  expect(selected()).toBe('beta');
  await type('nothing like it');
  expect(container.textContent).toContain('Nothing matches.');
  await press('Enter');
  expect(calls).toEqual([]);
});

it('opens the settings of a project with Shift', async () => {
  const runWithOptions = vi.fn();
  await show([item('projects', 'tether', { runWithOptions })]);
  await press('Enter', true);
  expect(runWithOptions).toHaveBeenCalledOnce();
  expect(calls).toEqual([]);
});

it('narrows the list instead of closing for a command that has choices', async () => {
  await show([item('commands', 'Change theme', { narrowTo: 'Theme: ' }), item('commands', 'Theme: Nord', { featured: false })]);
  expect(options()).toHaveLength(1);
  await press('Enter');
  expect(input().value).toBe('Theme: ');
  expect(document.activeElement).toBe(input());
  expect(selected()).toBe('Theme: Nord');
});

it('switches to ? transcript history search mode and supports Enter resume and Shift+Enter preview', async () => {
  vi.useFakeTimers();
  const search = vi.fn().mockResolvedValue({
    hits: [
      {
        cliTool: 'claude',
        sessionId: '22222222-2222-4222-8222-222222222222',
        workingDir: 'C:\\repo\\tether',
        title: 'Debug SSH keepalive',
        snippet: 'Updated keepalive backoff timer.',
        updatedAt: '2027-01-02T02:01:00Z',
        model: 'claude-sonnet-4-6',
        totalCost: 0.42,
        messageCount: 6,
        source: 'scan',
      },
    ],
    elapsedMs: 14,
    truncated: false,
  });
  vi.stubGlobal('electronAPI', { transcripts: { search } });

  const onResumeTranscript = vi.fn();
  const onPreviewTranscript = vi.fn();

  function HistoryHarness() {
    const [isOpen, setOpen] = useState(true);
    return createElement(Launcher, {
      isOpen,
      items: [],
      onClose: () => setOpen(false),
      onResumeTranscript,
      onPreviewTranscript,
    });
  }

  await act(async () => root.render(createElement(HistoryHarness)));
  await type('? keepalive');
  await act(async () => { vi.advanceTimersByTime(200); });

  expect(search).toHaveBeenCalledWith('keepalive', 'all');
  expect(container.textContent).toContain('Debug SSH keepalive');
  expect(container.textContent).toContain('$0.42');

  await press('Enter', true);
  expect(onPreviewTranscript).toHaveBeenCalledTimes(1);
  expect(onResumeTranscript).not.toHaveBeenCalled();

  vi.useRealTimers();
});
