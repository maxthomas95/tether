import { beforeEach, describe, expect, it, vi } from 'vitest';

const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock('electron', () => ({ app: { getAppMetrics: vi.fn(() => []) } }));
vi.mock('../logger', () => ({ createLogger: () => logger }));

import {
  MAX_REPAIRS_PER_RUN,
  REPAIR_COOLDOWN_MS,
  REPAIR_DISPLAY_SWITCH,
  createDisplayRepair,
  isRepairDisplayRequest,
  isRepairDisplayShortcut,
  registerRepairDisplayTask,
} from './display-repair';

const METRICS = [
  { pid: 100, type: 'Browser' },
  { pid: 200, type: 'GPU' },
  { pid: 300, type: 'Tab' },
  { pid: 400, type: 'Utility' },
];

function harness(metrics = METRICS) {
  let now = 1_000_000;
  const deps = {
    getAppMetrics: vi.fn(() => metrics),
    kill: vi.fn<(pid: number) => void>(),
    now: () => now,
  };
  return { deps, repair: createDisplayRepair(deps), advance: (ms: number) => { now += ms; } };
}

beforeEach(() => {
  for (const fn of Object.values(logger)) fn.mockClear();
});

describe('display repair', () => {
  it('ends only the GPU process', () => {
    const { deps, repair } = harness();
    expect(repair('shortcut')).toEqual({ ok: true });
    expect(deps.kill).toHaveBeenCalledOnce();
    expect(deps.kill).toHaveBeenCalledWith(200);
  });

  it('waits out the cooldown between repairs', () => {
    const { deps, repair, advance } = harness();
    repair('shortcut');
    advance(REPAIR_COOLDOWN_MS - 1);
    expect(repair('menu')).toEqual({ ok: false, reason: 'cooldown' });
    advance(1);
    expect(repair('menu')).toEqual({ ok: true });
    expect(deps.kill).toHaveBeenCalledTimes(2);
  });

  it(`stops after ${MAX_REPAIRS_PER_RUN} repairs in one run`, () => {
    const { deps, repair, advance } = harness();
    for (let i = 0; i < MAX_REPAIRS_PER_RUN; i++) {
      expect(repair('jump-list')).toEqual({ ok: true });
      advance(REPAIR_COOLDOWN_MS);
    }
    expect(repair('jump-list')).toEqual({ ok: false, reason: 'limit' });
    expect(deps.kill).toHaveBeenCalledTimes(MAX_REPAIRS_PER_RUN);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('limit'), expect.any(Object));
  });

  it('reports a missing GPU process without starting the cooldown', () => {
    const metrics = METRICS.filter(metric => metric.type !== 'GPU');
    const { deps, repair } = harness(metrics);
    expect(repair('menu')).toEqual({ ok: false, reason: 'no-gpu-process' });
    metrics.push({ pid: 201, type: 'GPU' });
    expect(repair('menu')).toEqual({ ok: true });
    expect(deps.kill).toHaveBeenCalledWith(201);
  });

  it('reports a failed kill, which does not count toward the limit', () => {
    const { deps, repair, advance } = harness();
    deps.kill.mockImplementationOnce(() => { throw new Error('ESRCH'); });
    expect(repair('menu')).toEqual({ ok: false, reason: 'failed' });
    for (let i = 0; i < MAX_REPAIRS_PER_RUN; i++) {
      advance(REPAIR_COOLDOWN_MS);
      expect(repair('menu')).toEqual({ ok: true });
    }
  });
});

describe('repair display shortcut', () => {
  const key = (overrides: Partial<Parameters<typeof isRepairDisplayShortcut>[0]>) => ({
    type: 'keyDown', key: 'F5', control: true, meta: false, shift: true, alt: false, isAutoRepeat: false, ...overrides,
  });

  it('matches Ctrl+Shift+F5 and Cmd+Shift+F5 on key down', () => {
    expect(isRepairDisplayShortcut(key({}))).toBe(true);
    expect(isRepairDisplayShortcut(key({ control: false, meta: true }))).toBe(true);
  });

  it.each([
    ['key up', { type: 'keyUp' }],
    ['a held key repeating', { isAutoRepeat: true }],
    ['F5 alone', { control: false, shift: false }],
    ['Ctrl+F5', { shift: false }],
    ['Shift+F5', { control: false }],
    ['Ctrl+Alt+Shift+F5', { alt: true }],
    ['another key', { key: 'F6' }],
  ])('ignores %s', (_label, overrides) => {
    expect(isRepairDisplayShortcut(key(overrides))).toBe(false);
  });
});

describe('repair display request from a second instance', () => {
  it('reads the request from the lock data or the command line', () => {
    expect(isRepairDisplayRequest([], { repairDisplay: true })).toBe(true);
    expect(isRepairDisplayRequest(['Tether.exe', REPAIR_DISPLAY_SWITCH], {})).toBe(true);
    expect(isRepairDisplayRequest(['Tether.exe'], { repairDisplay: false })).toBe(false);
    expect(isRepairDisplayRequest(['Tether.exe'], { repairDisplay: 'true' })).toBe(false);
    expect(isRepairDisplayRequest(['Tether.exe'], null)).toBe(false);
  });
});

describe('repair display Jump List task', () => {
  it('starts the installed executable with the repair switch', () => {
    const host = { setUserTasks: vi.fn(() => true) };
    registerRepairDisplayTask(host, 'C:\\Apps\\Tether\\Tether.exe');
    expect(host.setUserTasks).toHaveBeenCalledWith([expect.objectContaining({
      program: 'C:\\Apps\\Tether\\Tether.exe',
      arguments: REPAIR_DISPLAY_SWITCH,
      title: 'Repair display',
    })]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs when Windows refuses the task', () => {
    registerRepairDisplayTask({ setUserTasks: () => false }, 'Tether.exe');
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
