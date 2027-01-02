// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { CanvasAction, CanvasState } from '../lib/canvas-layout';
import type { SessionInfo } from '../../shared/types';
import { click, createView } from './visibility.test-helper';

const paneProps: Array<Record<string, unknown>> = [];
vi.mock('./TerminalPane', () => ({
  TerminalPane: (props: Record<string, unknown>) => {
    paneProps.push(props);
    return React.createElement('div', { className: 'mock-pane' },
      React.createElement('div', { className: 'terminal-pane-header' },
        React.createElement('span', { className: 'title' }, 'title'),
        React.createElement('button', { type: 'button' }, 'close')),
      React.createElement('div', { className: 'pane-body' }, 'body'));
  },
}));

const { CanvasLayout, resizeCanvasRect } = await import('./CanvasLayout');

let observerCallback: (() => void) | null = null;
class FakeResizeObserver {
  observe = vi.fn();
  disconnect = vi.fn();
  constructor(callback: () => void) { observerCallback = callback; }
}

let view: ReturnType<typeof createView>;
let dispatch: Mock<(action: CanvasAction) => void>;
const termManager = { focusPane: vi.fn() };

beforeEach(() => {
  view = createView();
  paneProps.length = 0;
  dispatch = vi.fn();
  termManager.focusPane.mockClear();
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  Object.assign(HTMLElement.prototype, {
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
  });
});
afterEach(async () => {
  await view.dispose();
  vi.unstubAllGlobals();
});

const sessions = [{ id: 's1', label: 'API', environmentId: 'local' }, { id: 's2', label: 'Web', environmentId: null }] as SessionInfo[];

function state(overrides: Partial<CanvasState> = {}): CanvasState {
  return {
    initialized: true,
    panels: [
      { id: 'p1', sessionId: 's1', x: 0, y: 0, width: 400, height: 300, z: 1 },
      { id: 'p2', sessionId: 's2', x: 450, y: 0, width: 300, height: 200, z: 2 },
    ],
    focusedPaneId: 'p1',
    maximizedPaneId: null,
    viewport: { x: 0, y: 0, width: 1000, height: 800 },
    ...overrides,
  };
}

async function render(s: CanvasState = state(), extra: Record<string, unknown> = {}) {
  const callbacks = { onChooseSession: vi.fn(), onDropComplete: vi.fn() };
  await view.render(React.createElement(CanvasLayout, {
    state: s, dispatch, termManager: termManager as never, sessions, environments: [{ id: 'local', name: 'Local', type: 'local', config: {}, envVars: {}, sessionCount: 0 }],
    defaultFontSize: 14, onFontSizeDelta: vi.fn(), onRestartInPane: vi.fn(),
    onChooseSession: callbacks.onChooseSession, onDropComplete: callbacks.onDropComplete,
    searchPaneId: null, searchFocusRequest: 0, onOpenTerminalSearch: vi.fn(), onCloseTerminalSearch: vi.fn(),
    ...extra,
  }));
  return callbacks;
}

const viewport = () => view.container.querySelector<HTMLElement>('.canvas-viewport')!;
const panel = (id: string) => view.container.querySelector<HTMLElement>(`[data-canvas-panel="${id}"]`)!;
const tool = (label: string) => [...view.container.querySelectorAll<HTMLButtonElement>('.canvas-tools button, .canvas-empty button')].find(b => b.textContent === label)!;

function pointer(type: string, init: { x: number; y: number; id?: number; button?: number }) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x, clientY: init.y, button: init.button ?? 0 });
  Object.defineProperty(event, 'pointerId', { value: init.id ?? 1 });
  return event;
}
async function fire(target: EventTarget, event: Event) {
  await act(async () => { target.dispatchEvent(event); });
}
async function drag(target: HTMLElement, from: [number, number], to: [number, number], end = 'pointerup') {
  await fire(target, pointer('pointerdown', { x: from[0], y: from[1] }));
  await fire(viewport(), pointer('pointermove', { x: to[0], y: to[1] }));
  await fire(viewport(), pointer(end, { x: to[0], y: to[1] }));
}

describe('resizeCanvasRect', () => {
  const rect = { x: 100, y: 100, width: 400, height: 300 };
  it.each([
    ['e', 50, 0, { x: 100, y: 100, width: 450, height: 300 }],
    ['s', 0, 40, { x: 100, y: 100, width: 400, height: 340 }],
    ['w', 50, 0, { x: 150, y: 100, width: 350, height: 300 }],
    ['n', 0, 50, { x: 100, y: 150, width: 400, height: 250 }],
    ['nw', 500, 500, { x: 220, y: 220, width: 280, height: 180 }],
  ])('resizes from %s', (edge, dx, dy, expected) => {
    expect(resizeCanvasRect(rect, edge, dx, dy)).toEqual(expected);
  });
});

describe('canvas workspace', () => {
  it('reports its size on mount and resize', async () => {
    await render();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SIZE', width: 0, height: 0 });
    dispatch.mockClear();
    observerCallback!();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SIZE', width: 0, height: 0 });
  });

  it('wires toolbar actions', async () => {
    const { onChooseSession } = await render();
    expect(view.container.querySelector('.canvas-panel-count')!.textContent).toBe('2 panels');
    await click(tool('Add session'));
    await click(tool('Go to focused'));
    await click(tool('Arrange panels'));
    expect(onChooseSession).toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_FOCUS', paneId: 'p1' });
    expect(dispatch).toHaveBeenCalledWith({ type: 'ARRANGE' });
  });

  it('invites the user to add sessions when the canvas is empty', async () => {
    const { onChooseSession } = await render(state({ panels: [], focusedPaneId: null }));
    expect(view.container.querySelector('.canvas-panel-count')!.textContent).toBe('0 panels');
    expect(tool('Go to focused').disabled).toBe(true);
    expect(tool('Arrange panels').disabled).toBe(true);
    await click(tool('Choose a session'));
    expect(onChooseSession).toHaveBeenCalled();
  });

  it('offers to jump back when every panel is off screen', async () => {
    await render(state({ focusedPaneId: null, panels: [{ id: 'far', sessionId: 's1', x: 5000, y: 5000, width: 300, height: 200, z: 1 }] }));
    expect(view.container.querySelector('.canvas-panel-count')!.textContent).toBe('1 panel');
    await click(tool('Go to a panel'));
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_FOCUS', paneId: 'far' });
  });

  it('pans with the arrow keys only when the canvas itself is focused', async () => {
    await render(state({ viewport: { x: 10, y: 20, width: 1000, height: 800 } }));
    for (const [keyName, x, y] of [['ArrowLeft', -70, 20], ['ArrowRight', 90, 20], ['ArrowUp', 10, -60], ['ArrowDown', 10, 100]] as const) {
      await fire(viewport(), new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }));
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'PAN', x, y });
    }
    dispatch.mockClear();
    await fire(viewport(), new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await fire(panel('p1').querySelector('.pane-body')!, new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('forwards pane focus requests as visible focus', async () => {
    await render();
    const layoutDispatch = paneProps[0].layoutDispatch as (action: unknown) => void;
    layoutDispatch({ type: 'SET_FOCUS', paneId: 'p2' });
    layoutDispatch({ type: 'SET_FOCUS', paneId: '' });
    layoutDispatch({ type: 'CLOSE_PANE', paneId: 'p2' });
    expect(dispatch.mock.calls.slice(-3)).toEqual([
      [{ type: 'FOCUS_VISIBLE', paneId: 'p2' }],
      [{ type: 'SET_FOCUS', paneId: '' }],
      [{ type: 'CLOSE_PANE', paneId: 'p2' }],
    ]);
    expect(paneProps[0].environment).toMatchObject({ id: 'local' });
    expect(paneProps[1].environment).toMatchObject({ id: 'local' });
  });
});

describe('gestures', () => {
  it('pans by dragging empty canvas', async () => {
    await render(state({ viewport: { x: 100, y: 50, width: 1000, height: 800 } }));
    await fire(viewport(), pointer('pointerdown', { x: 500, y: 500 }));
    expect(viewport().className).toContain('canvas-viewport--pan');
    await fire(viewport(), pointer('pointermove', { x: 480, y: 470, id: 2 }));
    await fire(viewport(), pointer('pointermove', { x: 450, y: 460 }));
    expect(viewport().style.backgroundPosition).toBe('-150px -90px');
    await fire(viewport(), pointer('pointerup', { x: 400, y: 450 }));
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'PAN', x: 200, y: 100 });
    expect(viewport().className).not.toContain('canvas-viewport--pan');
  });

  it('moves a panel by its header and resizes from an edge', async () => {
    await render();
    await drag(panel('p1').querySelector<HTMLElement>('.title')!, [10, 10], [60, 30]);
    expect(dispatch).toHaveBeenCalledWith({ type: 'FOCUS_VISIBLE', paneId: 'p1' });
    expect(termManager.focusPane).toHaveBeenCalledWith('p1');
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'RECT', paneId: 'p1', rect: { x: 50, y: 20, width: 400, height: 300 } });

    const edge = panel('p2').querySelector<HTMLElement>('[data-resize-edge="se"]')!;
    await fire(edge, pointer('pointerdown', { x: 0, y: 0 }));
    await fire(viewport(), pointer('pointermove', { x: 40, y: 20 }));
    expect(panel('p2').style.width).toBe('340px');
    await fire(viewport(), pointer('pointerup', { x: 40, y: 20 }));
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'RECT', paneId: 'p2', rect: { x: 450, y: 0, width: 340, height: 220 } });
  });

  it('ignores presses on pane content, header buttons, other buttons and while maximized', async () => {
    await render();
    await fire(panel('p1').querySelector('.pane-body')!, pointer('pointerdown', { x: 0, y: 0 }));
    await fire(panel('p1').querySelector('button')!, pointer('pointerdown', { x: 0, y: 0 }));
    await fire(viewport(), pointer('pointerdown', { x: 0, y: 0, button: 2 }));
    await fire(viewport(), pointer('pointerup', { x: 0, y: 0 }));
    expect(dispatch.mock.calls.filter(([a]) => a.type !== 'SIZE')).toEqual([]);

    await render(state({ maximizedPaneId: 'p1' }));
    expect(panel('p2')).toBeNull();
    expect(panel('p1').style.inset).toBe('0px');
    expect(panel('p1').querySelector('[data-resize-edge]')).toBeNull();
    await fire(panel('p1').querySelector('.title')!, pointer('pointerdown', { x: 0, y: 0 }));
    await fire(viewport(), new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(dispatch.mock.calls.filter(([a]) => a.type !== 'SIZE')).toEqual([]);
  });

  it('drops a cancelled gesture and one that lost capture', async () => {
    await render();
    await drag(panel('p1').querySelector<HTMLElement>('.title')!, [0, 0], [50, 50], 'pointercancel');
    expect(dispatch.mock.calls.some(([a]) => a.type === 'RECT')).toBe(false);

    (HTMLElement.prototype.hasPointerCapture as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    await fire(viewport(), pointer('pointerdown', { x: 0, y: 0, button: 1 }));
    await fire(viewport(), new Event('lostpointercapture', { bubbles: true }));
    expect(viewport().className).not.toContain('canvas-viewport--pan');
    await fire(viewport(), pointer('pointerup', { x: 9, y: 9 }));
    expect(dispatch.mock.calls.some(([a]) => a.type === 'PAN')).toBe(false);
  });

  it('toggles maximize by double clicking the header but not its buttons', async () => {
    await render();
    await fire(panel('p1').querySelector('.title')!, new MouseEvent('dblclick', { bubbles: true }));
    await fire(panel('p1').querySelector('button')!, new MouseEvent('dblclick', { bubbles: true }));
    await fire(panel('p1').querySelector('.pane-body')!, new MouseEvent('dblclick', { bubbles: true }));
    expect(dispatch.mock.calls.filter(([a]) => a.type === 'TOGGLE_MAXIMIZE')).toEqual([[{ type: 'TOGGLE_MAXIMIZE', paneId: 'p1' }]]);
  });

  it('resizes from the keyboard', async () => {
    await render();
    const edge = panel('p1').querySelector<HTMLElement>('[data-resize-edge="e"]')!;
    expect(edge.getAttribute('aria-label')).toBe('Resize API from right');
    await fire(edge, new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'RECT', paneId: 'p1', rect: { x: 0, y: 0, width: 416, height: 300 } });
    dispatch.mockClear();
    await fire(edge, new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('labels resize handles for panels without a session', async () => {
    await render(state({ panels: [{ id: 'p9', sessionId: 'gone', x: 0, y: 0, width: 300, height: 200, z: 1 }] }));
    expect(panel('p9').querySelector('[data-resize-edge="n"]')!.getAttribute('aria-label')).toBe('Resize session from top');
  });
});

describe('dropping sessions', () => {
  function dropEvent(type: string, types: string[], sessionId: string, x = 30, y = 40) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
    const dataTransfer = { types, dropEffect: 'none', getData: () => sessionId };
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    return { event, dataTransfer };
  }

  it('accepts session drags and opens the session where it was dropped', async () => {
    const { onDropComplete } = await render(state({ viewport: { x: 100, y: 200, width: 1000, height: 800 } }));
    const over = dropEvent('dragover', ['application/tether-session'], 's2');
    await fire(viewport(), over.event);
    expect(over.dataTransfer.dropEffect).toBe('copy');
    const other = dropEvent('dragover', ['text/plain'], '');
    await fire(viewport(), other.event);
    expect(other.dataTransfer.dropEffect).toBe('none');

    await fire(viewport(), dropEvent('drop', ['application/tether-session'], 's2').event);
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'OPEN', sessionId: 's2', position: { x: 130, y: 240 } });
    dispatch.mockClear();
    await fire(viewport(), dropEvent('drop', ['application/tether-session'], 'unknown').event);
    expect(dispatch).not.toHaveBeenCalled();
    expect(onDropComplete).toHaveBeenCalledTimes(2);
  });
});
