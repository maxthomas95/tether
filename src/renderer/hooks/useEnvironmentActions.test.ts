// @vitest-environment jsdom
import { act, createElement, useState, type Dispatch, type SetStateAction } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvironmentInfo } from '../../shared/types';
import { deferred } from '../components/visibility.test-helper';
import { useEnvironmentActions } from './useEnvironmentActions';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const existing: EnvironmentInfo = { id: 'vm', name: 'VM', type: 'ssh', config: { host: 'old.invalid' }, envVars: {}, sessionCount: 0 };
const create = vi.fn();
const update = vi.fn();
const reorder = vi.fn();
const list = vi.fn();
const notifyError = vi.fn();
let root: Root;
let container: HTMLDivElement;
let actions: ReturnType<typeof useEnvironmentActions>;
let environments: EnvironmentInfo[];
let setList: Dispatch<SetStateAction<EnvironmentInfo[]>>;

function Harness() {
  const [envs, setEnvs] = useState<EnvironmentInfo[]>([existing]);
  environments = envs;
  setList = setEnvs;
  actions = useEnvironmentActions(envs, setEnvs, notifyError);
  return null;
}

beforeEach(async () => {
  vi.stubGlobal('electronAPI', { environment: { create, update, reorder, list } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  container = document.createElement('div');
  root = createRoot(container);
  await act(async () => { root.render(createElement(Harness)); });
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  create.mockReset();
  update.mockReset();
  reorder.mockReset();
  list.mockReset();
  notifyError.mockReset();
});

it('adds a created environment and reports success', async () => {
  const added: EnvironmentInfo = { id: 'new', name: 'New', type: 'local', config: {}, envVars: {}, sessionCount: 0 };
  create.mockResolvedValue(added);
  let ok = false;
  await act(async () => { ok = await actions.handleCreateEnvironment('New', 'local', {}, {}); });
  expect(ok).toBe(true);
  expect(create).toHaveBeenCalledWith({ name: 'New', type: 'local', config: {}, envVars: {} });
  expect(environments).toEqual([existing, added]);
  expect(notifyError).not.toHaveBeenCalled();
});

it('reports a failed create without touching the list', async () => {
  const err = new Error('disk full');
  create.mockRejectedValue(err);
  let ok = true;
  await act(async () => { ok = await actions.handleCreateEnvironment('New', 'local', {}, {}); });
  expect(ok).toBe(false);
  expect(environments).toEqual([existing]);
  expect(notifyError).toHaveBeenCalledWith('Failed to create environment', err);
});

it('applies a saved update and reports success', async () => {
  update.mockResolvedValue(undefined);
  let ok = false;
  await act(async () => { ok = await actions.handleUpdateEnvironment('vm', 'VM 2', 'ssh', { host: 'new.invalid' }, { A: '1' }); });
  expect(ok).toBe(true);
  expect(update).toHaveBeenCalledWith('vm', { name: 'VM 2', type: 'ssh', config: { host: 'new.invalid' }, envVars: { A: '1' } });
  expect(environments).toEqual([{ ...existing, name: 'VM 2', config: { host: 'new.invalid' }, envVars: { A: '1' } }]);
});

it('reports a failed update and keeps the old values', async () => {
  const err = new Error('locked');
  update.mockRejectedValue(err);
  let ok = true;
  await act(async () => { ok = await actions.handleUpdateEnvironment('vm', 'VM 2', 'ssh', {}, {}); });
  expect(ok).toBe(false);
  expect(environments).toEqual([existing]);
  expect(notifyError).toHaveBeenCalledWith('Failed to update environment', err);
});

describe('reordering', () => {
  const local: EnvironmentInfo = { id: 'local', name: 'Local', type: 'local', config: {}, envVars: {}, sessionCount: 0 };
  const coder: EnvironmentInfo = { id: 'coder', name: 'Coder', type: 'coder', config: {}, envVars: {}, sessionCount: 0 };

  beforeEach(async () => {
    await act(async () => setList([local, existing, coder]));
  });

  it('shows a dropped environment in its new place at once and saves the order', async () => {
    const saved = deferred<void>();
    reorder.mockReturnValue(saved.promise);
    let pending!: Promise<void>;
    act(() => { pending = actions.handleDropEnvironment('coder', 'local', 'above'); });
    expect(environments.map(env => env.id)).toEqual(['coder', 'local', 'vm']);
    expect(reorder).toHaveBeenCalledWith(['coder', 'local', 'vm']);
    await act(async () => { saved.resolve(); await pending; });
    expect(notifyError).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it('saves nothing for a drop that changes nothing', async () => {
    await act(async () => { await actions.handleDropEnvironment('vm', 'vm', 'above'); });
    await act(async () => { await actions.handleDropEnvironment('local', 'vm', 'above'); });
    await act(async () => { await actions.handleDropEnvironment('gone', 'vm', 'below'); });
    expect(reorder).not.toHaveBeenCalled();
    expect(environments.map(env => env.id)).toEqual(['local', 'vm', 'coder']);
  });

  it('moves an environment up or down one place', async () => {
    reorder.mockResolvedValue(undefined);
    await act(async () => { await actions.handleMoveEnvironment('vm', 'up'); });
    expect(reorder).toHaveBeenLastCalledWith(['vm', 'local', 'coder']);
    expect(environments.map(env => env.id)).toEqual(['vm', 'local', 'coder']);
    await act(async () => { await actions.handleMoveEnvironment('vm', 'down'); });
    expect(reorder).toHaveBeenLastCalledWith(['local', 'vm', 'coder']);
    expect(environments.map(env => env.id)).toEqual(['local', 'vm', 'coder']);
  });

  it('does nothing when moving past either end or moving an unknown environment', async () => {
    await act(async () => { await actions.handleMoveEnvironment('local', 'up'); });
    await act(async () => { await actions.handleMoveEnvironment('coder', 'down'); });
    await act(async () => { await actions.handleMoveEnvironment('gone', 'down'); });
    expect(reorder).not.toHaveBeenCalled();
  });

  it('reports a failed save and reloads the stored order', async () => {
    const err = new Error('disk full');
    reorder.mockRejectedValue(err);
    list.mockResolvedValue([local, existing, coder]);
    await act(async () => { await actions.handleDropEnvironment('local', 'coder', 'below'); });
    expect(notifyError).toHaveBeenCalledWith('Failed to reorder environments', err);
    expect(environments.map(env => env.id)).toEqual(['local', 'vm', 'coder']);
  });

  it('keeps the order on screen when the reload also fails', async () => {
    reorder.mockRejectedValue(new Error('disk full'));
    list.mockRejectedValue(new Error('gone'));
    await act(async () => { await actions.handleDropEnvironment('local', 'coder', 'below'); });
    expect(environments.map(env => env.id)).toEqual(['vm', 'coder', 'local']);
  });
});
