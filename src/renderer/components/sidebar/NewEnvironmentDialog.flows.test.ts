// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvironmentType } from '../../../shared/types';
import { button, change, click, createView } from '../visibility.test-helper';
import { NewEnvironmentDialog } from './NewEnvironmentDialog';

vi.mock('../EnvVarEditor', () => ({ EnvVarEditor: () => null }));
vi.mock('../HelpAnchor', () => ({ HelpAnchor: () => null }));
vi.mock('../VaultPickerDialog', () => ({
  VaultPickerDialog: ({ isOpen, onClose, onSelect }: { isOpen: boolean; onClose: () => void; onSelect: (ref: string) => void }) => isOpen
    ? React.createElement('div', null,
      React.createElement('button', { onClick: () => onSelect('vault://kv/max/ssh/vm#password') }, 'pick'),
      React.createElement('button', { onClick: onClose }, 'close picker'))
    : null,
}));

let view: ReturnType<typeof createView>;
let api: ReturnType<typeof makeApi>;

function makeApi() {
  return {
    config: { get: vi.fn().mockResolvedValue('true') },
    vault: {
      status: vi.fn().mockResolvedValue({ enabled: true, loggedIn: true, identity: 'oidc-max' }),
      getConfig: vi.fn().mockResolvedValue({ mount: 'kv' }),
      writeSecret: vi.fn().mockResolvedValue(undefined),
    },
  };
}

beforeEach(() => {
  view = createView();
  api = makeApi();
  vi.stubGlobal('electronAPI', api);
});
afterEach(async () => {
  await view.dispose();
  vi.unstubAllGlobals();
});

type Editing = React.ComponentProps<typeof NewEnvironmentDialog>['editing'];

async function render(overrides: { editing?: Editing; initialType?: EnvironmentType; isOpen?: boolean; result?: boolean } = {}) {
  const onCreate = vi.fn().mockResolvedValue(overrides.result ?? true);
  const onUpdate = vi.fn().mockResolvedValue(overrides.result ?? true);
  const onClose = vi.fn();
  await view.render(React.createElement(NewEnvironmentDialog, {
    isOpen: overrides.isOpen ?? true, onClose, onCreate, onUpdate, editing: overrides.editing, initialType: overrides.initialType,
  }));
  return { onCreate, onUpdate, onClose };
}

const byId = <T extends HTMLElement = HTMLInputElement>(suffix: string) => view.container.querySelector<T>(`[id$="${suffix}"]`)!;
const labelled = (label: string) => view.container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const control = (label: string) => [...view.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"], input[type="radio"]')]
  .find(input => input.parentElement?.textContent?.includes(label))!;
const primary = () => view.container.querySelector<HTMLButtonElement>('.dialog-footer .form-btn--primary')!;
const text = () => view.container.textContent ?? '';

async function fillSsh(name = 'VM', host = 'vm.invalid') {
  await change(byId('-name'), name);
  await change(byId('-host'), host);
}

it('renders nothing while closed', async () => {
  await render({ isOpen: false });
  expect(view.container.innerHTML).toBe('');
});

describe('creating SSH environments', () => {
  it('saves agent auth with defaults filled in', async () => {
    const { onCreate, onClose } = await render();
    await fillSsh(' VM ', ' vm.invalid ');
    await change(labelled('SSH port'), 'abc');
    await change(byId('-username'), '  ');
    await change(byId('-directory'), '  ');
    await click(control('Install CLI status hooks'));
    await click(primary());
    expect(onCreate).toHaveBeenCalledWith('VM', 'ssh', {
      host: 'vm.invalid', port: 22, username: 'root', defaultDir: '~', useAgent: true, remoteCliHooks: true,
    }, {});
    expect(onClose).toHaveBeenCalled();
  });

  it('saves a private key path', async () => {
    const { onCreate } = await render();
    await fillSsh();
    await change(labelled('SSH port'), '2222');
    await change(byId('-username'), 'max');
    await click(control('Private Key File'));
    await change(labelled('Private key path'), ' ~/.ssh/id ');
    await click(primary());
    expect(onCreate.mock.calls[0][2]).toEqual({ host: 'vm.invalid', port: 2222, username: 'max', defaultDir: '~', privateKeyPath: '~/.ssh/id' });
  });

  it('saves neither key nor agent for an empty key path', async () => {
    const { onCreate } = await render();
    await fillSsh();
    await click(control('Private Key File'));
    await click(primary());
    expect(onCreate.mock.calls[0][2]).not.toHaveProperty('privateKeyPath');
    expect(onCreate.mock.calls[0][2]).not.toHaveProperty('useAgent');
  });

  it('requires a password and turns sudo off remote hooks', async () => {
    const { onCreate } = await render();
    await fillSsh();
    await click(control('Password'));
    expect(primary().disabled).toBe(true);
    await change(labelled('SSH password'), 'hunter2');
    await click(control('Install CLI status hooks'));
    await click(control('Run as root'));
    expect(control('Install CLI status hooks').disabled).toBe(true);
    expect(text()).toContain('Not available for sudo-elevated environments');
    await click(primary());
    expect(onCreate.mock.calls[0][2]).toMatchObject({ password: 'hunter2', useSudo: true });
    expect(onCreate.mock.calls[0][2]).not.toHaveProperty('remoteCliHooks');
  });

  it('stores the password in Vault at the suggested or edited path', async () => {
    api.vault.writeSecret.mockRejectedValueOnce(new Error('denied')).mockRejectedValueOnce('flat');
    const { onCreate } = await render();
    await fillSsh('My VM');
    await click(control('Password'));
    await change(labelled('SSH password'), 'pw');
    await click(control('Store in Vault'));
    expect(labelled('Password Vault path').value).toBe('vault://kv/max/tether/ssh/my-vm#password');

    await click(primary());
    expect(text()).toContain('Failed to write to Vault: denied');
    await click(primary());
    expect(text()).toContain('Failed to write to Vault: flat');
    expect(onCreate).not.toHaveBeenCalled();

    await change(labelled('Password Vault path'), ' vault://kv/custom#pw ');
    await click(primary());
    expect(api.vault.writeSecret).toHaveBeenLastCalledWith('vault://kv/custom#pw', 'pw');
    expect(onCreate.mock.calls[0][2].password).toBe('vault://kv/custom#pw');
  });

  it('uses a picked Vault reference verbatim', async () => {
    const { onCreate } = await render();
    await fillSsh();
    await click(control('Password'));
    await click(button(view.container, 'Browse Vault'));
    await click(button(view.container, 'close picker'));
    await click(button(view.container, 'Browse Vault'));
    await click(button(view.container, 'pick'));
    expect(labelled('SSH password').type).toBe('text');
    expect(text()).toContain('Resolved from Vault at connect time.');
    await click(button(view.container, 'Clear'));
    expect(labelled('SSH password').value).toBe('');
    await click(button(view.container, 'Browse Vault'));
    await click(button(view.container, 'pick'));
    await click(primary());
    expect(api.vault.writeSecret).not.toHaveBeenCalled();
    expect(onCreate.mock.calls[0][2].password).toBe('vault://kv/max/ssh/vm#password');
  });

  it('suggests a Vault path from the host when unnamed', async () => {
    await render();
    await change(byId('-host'), 'box.invalid');
    await click(control('Password'));
    await change(labelled('SSH password'), 'pw');
    await click(control('Store in Vault'));
    expect(labelled('Password Vault path').value).toContain('/ssh/box-invalid#password');
  });

  it('explains when remote hooks need the global toggle and when Vault is unavailable', async () => {
    api.config.get.mockRejectedValue(new Error('x'));
    api.vault.status.mockRejectedValue(new Error('x'));
    api.vault.getConfig.mockRejectedValue(new Error('x'));
    await render();
    expect(control('Install CLI status hooks').disabled).toBe(true);
    expect(text()).toContain('Requires the global "CLI status hooks" toggle');
    await click(control('Password'));
    expect([...view.container.querySelectorAll('button')].some(b => b.textContent === 'Browse Vault')).toBe(false);
  });

  it('keeps the dialog open when creation fails', async () => {
    const { onClose } = await render({ result: false });
    await fillSsh();
    await click(primary());
    expect(onClose).not.toHaveBeenCalled();
    expect(primary().disabled).toBe(false);
    expect(primary().textContent).toBe('Create Environment');
  });
});

describe('other environment types', () => {
  it('creates a Coder environment preselected by the caller', async () => {
    const { onCreate } = await render({ initialType: 'coder' });
    expect(byId<HTMLSelectElement>('-type').value).toBe('coder');
    await change(byId('-name'), 'Coder');
    await change(byId('-coder-path'), '  ');
    await click(control('Allow insecure TLS'));
    await click(primary());
    expect(onCreate).toHaveBeenCalledWith('Coder', 'coder', { binaryPath: 'coder', allowInsecureTls: true }, {});
  });

  it('creates a local environment', async () => {
    const { onCreate } = await render();
    await change(byId<HTMLSelectElement>('-type'), 'local');
    await change(byId('-name'), 'Here');
    await click(primary());
    expect(onCreate).toHaveBeenCalledWith('Here', 'local', {}, {});
  });

  it('closes from the close and cancel buttons', async () => {
    const { onClose } = await render();
    await click(view.container.querySelector<HTMLButtonElement>('.dialog-close')!);
    await click(button(view.container, 'Cancel'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('editing', () => {
  it.each([
    [{ host: 'vm', port: 2200, username: 'max', defaultDir: '/srv', useAgent: true, remoteCliHooks: true }, 'SSH Agent', { useAgent: true, remoteCliHooks: true }],
    [{ host: 'vm', privateKeyPath: '~/.ssh/k' }, 'Private Key File', { privateKeyPath: '~/.ssh/k' }],
    [{ host: 'vm', password: 'old', useSudo: true }, 'Password', { password: 'old', useSudo: true }],
    [{ host: 'vm' }, 'SSH Agent', { useAgent: true }],
  ])('pre-fills SSH config %j', async (config, checkedLabel, saved) => {
    const { onUpdate, onCreate } = await render({ editing: { id: 'e1', name: 'VM', type: 'ssh', config, envVars: { A: '1' } } });
    expect(text()).toContain('Edit Environment');
    expect(byId<HTMLSelectElement>('-type').disabled).toBe(true);
    expect(control(checkedLabel).checked).toBe(true);
    await click(primary());
    expect(onCreate).not.toHaveBeenCalled();
    expect(onUpdate.mock.calls[0][0]).toBe('e1');
    expect(onUpdate.mock.calls[0][3]).toMatchObject(saved);
    expect(onUpdate.mock.calls[0][4]).toEqual({ A: '1' });
  });

  it('keeps the color and saves another one', async () => {
    const { onUpdate } = await render({ editing: { id: 'e1', name: 'Here', type: 'local', config: {}, envVars: {}, color: 'pink' } });
    const choice = (color: string) => view.container.querySelector<HTMLInputElement>(`input[type="radio"][value="${color}"]`)!;
    expect(choice('pink').checked).toBe(true);
    await click(choice('teal'));
    await click(primary());
    expect(onUpdate).toHaveBeenCalledWith('e1', 'Here', 'local', {}, {}, 'teal');
  });

  it('pre-fills Coder config and shows saving progress', async () => {
    let finish!: (ok: boolean) => void;
    const onUpdate = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
    await view.render(React.createElement(NewEnvironmentDialog, {
      isOpen: true, onClose: vi.fn(), onCreate: vi.fn(), onUpdate,
      editing: { id: 'c1', name: 'Coder', type: 'coder', config: { binaryPath: '/bin/coder', allowInsecureTls: true }, envVars: undefined as never },
      initialType: 'ssh',
    }));
    expect(byId('-coder-path').value).toBe('/bin/coder');
    expect(control('Allow insecure TLS').checked).toBe(true);
    await click(primary());
    expect(primary().textContent).toBe('Saving…');
    await click(primary());
    expect(onUpdate).toHaveBeenCalledTimes(1);
    finish(true);
  });

  it('pre-fills Coder defaults', async () => {
    await render({ editing: { id: 'c1', name: 'Coder', type: 'coder', config: undefined as never, envVars: {} } });
    expect(byId('-coder-path').value).toBe('coder');
    expect(control('Allow insecure TLS').checked).toBe(false);
  });
});
