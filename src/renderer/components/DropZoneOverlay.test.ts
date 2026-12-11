// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DropZoneOverlay } from './DropZoneOverlay';
import { createView } from './visibility.test-helper';

type Props = React.ComponentProps<typeof DropZoneOverlay>;

let view: ReturnType<typeof createView>;
beforeEach(() => {
  view = createView();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 0, right: 400, bottom: 200, width: 400, height: 200, x: 0, y: 0, toJSON: () => ({}),
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await view.dispose();
});

async function render(overrides: Partial<Props> = {}) {
  const layoutDispatch = vi.fn();
  await view.render(React.createElement(DropZoneOverlay, {
    paneId: 'pane-1', layoutDispatch, currentLeafCount: 1, maxPanes: 4, ...overrides,
  }));
  return layoutDispatch;
}

const overlay = () => view.container.querySelector<HTMLElement>('.drop-zone-overlay')!;
const highlight = () => view.container.querySelector<HTMLElement>('.drop-preview-highlight');

function transfer(data: Record<string, string> = {}) {
  return { dropEffect: 'none', getData: (type: string) => data[type] ?? '' };
}
async function drag(type: 'dragover' | 'drop', x: number, y: number, dataTransfer = transfer()) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  await act(async () => { overlay().dispatchEvent(event); });
  return dataTransfer;
}

describe('edge zones', () => {
  it.each([
    ['left', 10, 100, { top: '0px', left: '0px', width: '50%', height: '100%' }],
    ['right', 390, 100, { top: '0px', right: '0px', width: '50%', height: '100%' }],
    ['top', 200, 5, { top: '0px', left: '0px', width: '100%', height: '50%' }],
    ['bottom', 200, 195, { bottom: '0px', left: '0px', width: '100%', height: '50%' }],
  ] as const)('highlights the %s half for a pointer nearest that edge', async (zone, x, y, style) => {
    const dispatch = await render();
    const dt = await drag('dragover', x, y);
    expect(dt.dropEffect).toBe('move');
    for (const [prop, value] of Object.entries(style)) {
      expect(highlight()!.style.getPropertyValue(prop)).toBe(value);
    }
    await drag('drop', x, y, transfer({ 'application/tether-session': 'sess-9' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'ADD_PANE', targetPaneId: 'pane-1', sessionId: 'sess-9', zone });
    expect(highlight()).toBeNull();
  });

  it('clears the highlight when the drag leaves', async () => {
    await render();
    await drag('dragover', 10, 100);
    expect(highlight()).not.toBeNull();
    await act(async () => { overlay().dispatchEvent(new Event('dragleave', { bubbles: true })); });
    expect(highlight()).toBeNull();
  });
});

describe('quadrant zones', () => {
  it.each([
    ['top-left', 10, 10, { top: '0px', left: '0px' }],
    ['top-right', 390, 10, { top: '0px', left: '50%' }],
    ['bottom-left', 10, 190, { top: '50%', left: '0px' }],
    ['bottom-right', 390, 190, { top: '50%', left: '50%' }],
  ] as const)('splits two panes into the %s quadrant', async (zone, x, y, style) => {
    const dispatch = await render({ currentLeafCount: 2, maxPanes: 4 });
    await drag('dragover', x, y);
    expect(highlight()!.style.top).toBe(style.top);
    expect(highlight()!.style.left).toBe(style.left);
    expect(highlight()!.style.width).toBe('50%');
    await drag('drop', x, y, transfer({ 'application/tether-pane': 'pane-2' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'MOVE_PANE', sourcePaneId: 'pane-2', targetPaneId: 'pane-1', zone });
  });

  it('uses edges instead of quadrants when four panes are not allowed', async () => {
    await render({ currentLeafCount: 2, maxPanes: 3 });
    await drag('dragover', 10, 100);
    expect(highlight()!.style.height).toBe('100%');
  });
});

describe('placeholder targets', () => {
  it('fills the placeholder and replaces its session on drop', async () => {
    const dispatch = await render({ isTargetPlaceholder: true, currentLeafCount: 4, maxPanes: 4 });
    await drag('dragover', 10, 10);
    expect(highlight()!.getAttribute('style')).toContain('inset: 0');
    await drag('drop', 10, 10, transfer({ 'application/tether-session': 'sess-1' }));
    expect(dispatch.mock.calls).toEqual([
      [{ type: 'REPLACE_SESSION', paneId: 'pane-1', sessionId: 'sess-1' }],
      [{ type: 'SET_FOCUS', paneId: 'pane-1' }],
    ]);
  });

  it('defaults to the center zone when dropped without a dragover', async () => {
    const dispatch = await render({ isTargetPlaceholder: true });
    await drag('drop', 0, 0, transfer({ 'application/tether-pane': 'pane-3' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'MOVE_PANE', sourcePaneId: 'pane-3', targetPaneId: 'pane-1', zone: 'center' });
  });
});

describe('drops', () => {
  it('defaults to the right zone when dropped without a dragover', async () => {
    const dispatch = await render();
    await drag('drop', 0, 0, transfer({ 'application/tether-session': 'sess-2' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'ADD_PANE', targetPaneId: 'pane-1', sessionId: 'sess-2', zone: 'right' });
  });

  it('ignores a pane dropped onto itself and drops with no payload', async () => {
    const dispatch = await render();
    await drag('drop', 10, 100, transfer({ 'application/tether-pane': 'pane-1' }));
    await drag('drop', 10, 100, transfer());
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('pane limit', () => {
  it('blocks new sessions once the layout is full', async () => {
    const dispatch = await render({ currentLeafCount: 4, maxPanes: 4 });
    expect(view.container.querySelector('.drop-preview-blocked')!.textContent).toBe('Maximum panes reached');
    const dt = await drag('dragover', 10, 100);
    expect(dt.dropEffect).toBe('none');
    expect(highlight()).toBeNull();
    await drag('drop', 10, 100, transfer({ 'application/tether-session': 'sess-3' }));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('still allows rearranging panes in a full layout', async () => {
    const dispatch = await render({ currentLeafCount: 4, maxPanes: 4, isPaneDrag: true });
    expect(view.container.querySelector('.drop-preview-blocked')).toBeNull();
    await drag('dragover', 390, 100);
    await drag('drop', 390, 100, transfer({ 'application/tether-pane': 'pane-4' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'MOVE_PANE', sourcePaneId: 'pane-4', targetPaneId: 'pane-1', zone: 'right' });
  });
});
