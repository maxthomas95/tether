// @vitest-environment jsdom
import React, { act, createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, createView } from '../visibility.test-helper';
import { ENVIRONMENT_DRAG_TYPE, EnvironmentGroupHeader } from './EnvironmentGroupHeader';

type Props = React.ComponentProps<typeof EnvironmentGroupHeader>;

let view: ReturnType<typeof createView>;
beforeEach(() => { view = createView(); });
afterEach(async () => { await view.dispose(); });

function baseProps(overrides: Partial<Props> = {}): Props {
  return {
    environment: { id: 'vm', name: 'Linux VM' },
    collapsed: false,
    runningCount: 0,
    menuOpen: false,
    menuRef: createRef<HTMLDivElement>(),
    position: 1,
    canMoveUp: true,
    canMoveDown: true,
    onToggleCollapsed: vi.fn(),
    onToggleMenu: vi.fn(),
    onCloseMenu: vi.fn(),
    onEdit: vi.fn(),
    onCliTools: vi.fn(),
    onDelete: vi.fn(),
    onMove: vi.fn(),
    onDropEnvironment: vi.fn(),
    ...overrides,
  };
}

async function render(overrides: Partial<Props> = {}) {
  const props = baseProps(overrides);
  await view.render(React.createElement(EnvironmentGroupHeader, props));
  return props;
}

const header = () => view.container.querySelector<HTMLElement>('.env-group-header')!;
const menuItem = (label: string) => {
  const found = [...view.container.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === label);
  expect(found, `menu item ${label}`).toBeDefined();
  return found!;
};

async function fire(target: EventTarget, event: Event) {
  await act(async () => { target.dispatchEvent(event); });
}
async function key(target: EventTarget, keyName: string) {
  await fire(target, new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }));
}

function fakeDataTransfer(types: string[], payload = '') {
  return { types, getData: vi.fn(() => payload), setData: vi.fn(), dropEffect: 'none', effectAllowed: 'none' };
}

function dragEvent(type: string, dataTransfer: ReturnType<typeof fakeDataTransfer>, clientY = 0) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  return event;
}

/** jsdom has no layout; give the header a 20px box starting at y=100. */
function placeHeader() {
  header().getBoundingClientRect = () => ({ top: 100, height: 20, bottom: 120, left: 0, right: 200, width: 200, x: 0, y: 100, toJSON: () => ({}) });
}

describe('menu', () => {
  it('moves the environment up or down and closes the menu', async () => {
    const props = await render({ menuOpen: true });
    await click(menuItem('Move up'));
    expect(props.onCloseMenu).toHaveBeenCalledTimes(1);
    expect(props.onMove).toHaveBeenCalledWith('up');
    await click(menuItem('Move down'));
    expect(props.onMove).toHaveBeenLastCalledWith('down');
  });

  it('disables a move past either end', async () => {
    const props = await render({ menuOpen: true, canMoveUp: false });
    expect(menuItem('Move up').getAttribute('aria-disabled')).toBe('true');
    expect(menuItem('Move down').getAttribute('aria-disabled')).toBeNull();
    await click(menuItem('Move up'));
    expect(props.onMove).not.toHaveBeenCalled();
    expect(props.onCloseMenu).not.toHaveBeenCalled();
  });

  it('hides the move items when there is nothing to reorder', async () => {
    await render({ menuOpen: true, canMoveUp: false, canMoveDown: false });
    const labels = [...view.container.querySelectorAll('[role="menuitem"]')].map(item => item.textContent);
    expect(labels).toEqual(['Edit', 'CLI tools…', 'Delete']);
  });

  it('returns focus to the header once the move lands', async () => {
    const props = await render({ menuOpen: true, position: 1 });
    await click(menuItem('Move up'));
    expect(document.activeElement).not.toBe(header());
    await view.render(React.createElement(EnvironmentGroupHeader, { ...props, menuOpen: false, position: 0 }));
    expect(document.activeElement).toBe(header());
  });

  it('runs the existing actions after closing the menu', async () => {
    const props = await render({ menuOpen: true });
    await click(menuItem('Edit'));
    await click(menuItem('CLI tools…'));
    await click(menuItem('Delete'));
    expect(props.onEdit).toHaveBeenCalledTimes(1);
    expect(props.onCliTools).toHaveBeenCalledTimes(1);
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    expect(props.onCloseMenu).toHaveBeenCalledTimes(3);
    expect(props.onToggleCollapsed).not.toHaveBeenCalled();
  });
});

describe('header', () => {
  it('toggles collapse by click or keyboard and shows the active count', async () => {
    const props = await render({ runningCount: 2, collapsed: true });
    expect(header().getAttribute('aria-expanded')).toBe('false');
    expect(header().textContent).toContain('Linux VM');
    expect(view.container.querySelector('.env-group-active')?.textContent).toBe(' 2 active');
    await click(header());
    await key(header(), 'Enter');
    expect(props.onToggleCollapsed).toHaveBeenCalledTimes(2);
  });

  it('opens the menu from a right-click or the actions button without collapsing', async () => {
    const props = await render();
    const contextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    await fire(header(), contextMenu);
    expect(contextMenu.defaultPrevented).toBe(true);
    const actions = view.container.querySelector<HTMLButtonElement>('.env-group-menu')!;
    expect(actions.getAttribute('aria-label')).toBe('Actions for Linux VM');
    await click(actions);
    await key(actions, 'Enter');
    expect(props.onToggleMenu).toHaveBeenCalledTimes(2);
    expect(props.onToggleCollapsed).not.toHaveBeenCalled();
  });
});

describe('menu keyboard', () => {
  const menu = () => view.container.querySelector<HTMLElement>('[role="menu"]')!;

  it('cycles focus through the items with the arrow keys', async () => {
    await render({ menuOpen: true });
    const labels = () => (document.activeElement as HTMLElement | null)?.textContent;
    menuItem('Edit').focus();
    await key(menuItem('Edit'), 'ArrowDown');
    expect(labels()).toBe('CLI tools…');
    await key(document.activeElement!, 'ArrowUp');
    expect(labels()).toBe('Edit');
    await key(document.activeElement!, 'ArrowUp');
    expect(labels()).toBe('Delete');
    await key(document.activeElement!, 'ArrowDown');
    expect(labels()).toBe('Edit');
  });

  it('closes on Escape and returns focus to the actions button', async () => {
    const props = await render({ menuOpen: true });
    menuItem('Edit').focus();
    await key(menu(), 'Escape');
    expect(props.onCloseMenu).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(view.container.querySelector('.env-group-menu'));
    expect(props.onToggleCollapsed).not.toHaveBeenCalled();
  });

  it('activates items from the keyboard', async () => {
    const props = await render({ menuOpen: true });
    await key(menuItem('Move down'), 'Enter');
    await key(menuItem('Move up'), ' ');
    await key(menuItem('Edit'), 'Enter');
    await key(menuItem('CLI tools…'), 'Enter');
    await key(menuItem('Delete'), 'Enter');
    expect((props.onMove as ReturnType<typeof vi.fn>).mock.calls).toEqual([['down'], ['up']]);
    expect(props.onEdit).toHaveBeenCalledTimes(1);
    expect(props.onCliTools).toHaveBeenCalledTimes(1);
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    expect(props.onToggleCollapsed).not.toHaveBeenCalled();
  });

  it('ignores a keyboard move past the end', async () => {
    const props = await render({ menuOpen: true, canMoveDown: false });
    await key(menuItem('Move down'), 'Enter');
    expect(props.onMove).not.toHaveBeenCalled();
  });
});

describe('drag and drop', () => {
  it('carries its id under its own drag type', async () => {
    await render();
    expect(header().getAttribute('draggable')).toBe('true');
    const transfer = fakeDataTransfer([]);
    await fire(header(), dragEvent('dragstart', transfer));
    expect(transfer.setData).toHaveBeenCalledWith(ENVIRONMENT_DRAG_TYPE, 'vm');
    expect(transfer.effectAllowed).toBe('move');
  });

  it('is not draggable while its menu is open', async () => {
    await render({ menuOpen: true });
    expect(header().getAttribute('draggable')).toBe('false');
  });

  it('shows where the environment will land and drops it there', async () => {
    const props = await render();
    placeHeader();
    const transfer = fakeDataTransfer([ENVIRONMENT_DRAG_TYPE], 'local');

    const over = dragEvent('dragover', transfer, 105);
    await fire(header(), over);
    expect(over.defaultPrevented).toBe(true);
    expect(header().classList.contains('env-group-header--drop-above')).toBe(true);

    await fire(header(), dragEvent('dragover', transfer, 115));
    expect(header().classList.contains('env-group-header--drop-below')).toBe(true);

    await fire(header(), dragEvent('drop', transfer, 115));
    expect(props.onDropEnvironment).toHaveBeenCalledWith('local', 'vm', 'below');
    expect(header().className).toBe('env-group-header');
  });

  it('ignores session and repo-group drags', async () => {
    const props = await render();
    placeHeader();
    for (const type of ['application/tether-session', 'application/tether-repogroup']) {
      const transfer = fakeDataTransfer([type], 'x');
      const over = dragEvent('dragover', transfer, 105);
      await fire(header(), over);
      expect(over.defaultPrevented).toBe(false);
      await fire(header(), dragEvent('drop', transfer, 105));
    }
    expect(header().className).toBe('env-group-header');
    expect(props.onDropEnvironment).not.toHaveBeenCalled();
  });

  it('does not offer itself as a drop target while it is being dragged', async () => {
    const props = await render();
    placeHeader();
    const transfer = fakeDataTransfer([ENVIRONMENT_DRAG_TYPE], 'vm');
    await fire(header(), dragEvent('dragstart', transfer));
    const over = dragEvent('dragover', transfer, 105);
    await fire(header(), over);
    expect(over.defaultPrevented).toBe(false);
    await fire(header(), dragEvent('drop', transfer, 105));
    expect(props.onDropEnvironment).not.toHaveBeenCalled();

    await fire(header(), dragEvent('dragend', transfer));
    const later = dragEvent('dragover', fakeDataTransfer([ENVIRONMENT_DRAG_TYPE], 'local'), 105);
    await fire(header(), later);
    expect(later.defaultPrevented).toBe(true);
  });

  it('clears the indicator when the drag leaves, but not when it moves onto a child', async () => {
    await render();
    placeHeader();
    const transfer = fakeDataTransfer([ENVIRONMENT_DRAG_TYPE], 'local');
    await fire(header(), dragEvent('dragover', transfer, 105));
    const child = header().querySelector('button')!;
    const intoChild = new MouseEvent('dragleave', { bubbles: true, relatedTarget: child });
    await fire(header(), intoChild);
    expect(header().classList.contains('env-group-header--drop-above')).toBe(true);
    await fire(header(), new MouseEvent('dragleave', { bubbles: true, relatedTarget: document.body }));
    expect(header().className).toBe('env-group-header');
  });
});
