// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SessionInfo } from '../../shared/types';
import { useSeenSessions } from './useSeenSessions';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let hook: ReturnType<typeof useSeenSessions>;
let focused: boolean;
const session = (id: string, statusSince: number) => ({ id, statusSince }) as SessionInfo;

function Harness({ sessions, visible }: { sessions: SessionInfo[]; visible: ReadonlySet<string> }) {
  hook = useSeenSessions(sessions, visible);
  return null;
}
const render = (sessions: SessionInfo[], visible: string[]) => act(() => root.render(createElement(Harness, { sessions, visible: new Set(visible) })));
const setFocus = (value: boolean) => { focused = value; act(() => { globalThis.dispatchEvent(new Event(value ? 'focus' : 'blur')); }); };
const seen = () => [...hook.seenIds].sort();

beforeEach(() => {
  focused = true;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  root = createRoot(document.createElement('div'));
});
afterEach(() => { act(() => root.unmount()); vi.restoreAllMocks(); });

it('remembers a session that was on screen, until its status changes', () => {
  render([session('a', 1), session('b', 1)], ['a']);
  expect(seen()).toEqual(['a']);
  render([session('a', 1), session('b', 1)], ['b']);
  expect(seen()).toEqual(['a', 'b']);
  render([session('a', 2), session('b', 1)], ['b']);
  expect(seen()).toEqual(['b']);
});

it('does not count a terminal behind another app as seen until the user is back', () => {
  render([session('a', 1)], ['a']);
  setFocus(false);
  render([session('a', 2)], ['a']);
  expect(seen()).toEqual([]);
  setFocus(true);
  expect(seen()).toEqual(['a']);
  setFocus(false);
  expect(seen()).toEqual(['a']);
});

it('marks chosen sessions as seen', () => {
  render([session('a', 1), session('b', 1)], []);
  act(() => hook.markSeen(new Set(['b'])));
  expect(seen()).toEqual(['b']);
});
