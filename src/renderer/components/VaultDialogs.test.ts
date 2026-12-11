// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultPlaintextSecret } from '../../shared/types';
import { VaultPickerDialog } from './VaultPickerDialog';
import { MigrateToVaultDialog } from './MigrateToVaultDialog';
import { button, change, click, createView, deferred } from './visibility.test-helper';

let view: ReturnType<typeof createView>;
let vault: {
  getConfig: ReturnType<typeof vi.fn>;
  status: ReturnType<typeof vi.fn>;
  listKeys: ReturnType<typeof vi.fn>;
  listFields: ReturnType<typeof vi.fn>;
  listPlaintext: ReturnType<typeof vi.fn>;
  migrateSecret: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  view = createView();
  vault = {
    getConfig: vi.fn().mockResolvedValue({ mount: 'kv' }),
    status: vi.fn().mockResolvedValue({ loggedIn: true, identity: 'oidc-max' }),
    listKeys: vi.fn().mockResolvedValue([]),
    listFields: vi.fn().mockResolvedValue([]),
    listPlaintext: vi.fn().mockResolvedValue([]),
    migrateSecret: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal('electronAPI', { vault });
});
afterEach(async () => {
  await view.dispose();
  vi.unstubAllGlobals();
});

const text = () => view.container.textContent ?? '';
const rowButton = (label: string) => [...view.container.querySelectorAll<HTMLButtonElement>('.vault-picker-row')]
  .find(row => row.querySelector('.env-editor-preset-key')!.textContent!.includes(label))!;
const browsing = () => view.container.querySelector('code')!.textContent;

describe('VaultPickerDialog', () => {
  async function render(isOpen = true) {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    await view.render(React.createElement(VaultPickerDialog, { isOpen, onClose, onSelect }));
    return { onClose, onSelect };
  }

  it('renders nothing while closed', async () => {
    await render(false);
    expect(view.container.innerHTML).toBe('');
    expect(vault.getConfig).not.toHaveBeenCalled();
  });

  it('asks the user to log in when Vault is unavailable', async () => {
    vault.getConfig.mockRejectedValue(new Error('no config'));
    vault.status.mockRejectedValue(new Error('offline'));
    const { onClose } = await render();
    expect(text()).toContain('Not logged in to Vault');
    expect(vault.listKeys).not.toHaveBeenCalled();
    await click(button(view.container, 'Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('roots at the identity folder, browses folders and picks a field', async () => {
    vault.listKeys.mockImplementation(async (_mount: string, path: string) => {
      if (path === 'max/') return ['tether/', 'top-secret'];
      if (path === 'max/tether') return ['ssh/', 'api'];
      return [];
    });
    vault.listFields.mockResolvedValue(['password', 'token']);
    const { onClose, onSelect } = await render();

    expect(browsing()).toBe('kv/max/');
    expect(text()).toContain('scoped to your folder');
    expect(vault.listKeys).toHaveBeenCalledWith('kv', 'max/');
    expect(button(view.container, '← Up').disabled).toBe(true);
    expect(rowButton('tether').textContent).toContain('folder');

    await click(rowButton('tether'));
    expect(browsing()).toBe('kv/max/tether');
    expect(button(view.container, '← Up').disabled).toBe(false);

    await click(rowButton('api'));
    expect(vault.listFields).toHaveBeenCalledWith('kv', 'max/tether/api');
    expect(rowButton('api').style.background).toBe('var(--bg-tertiary)');
    await click(rowButton('#token'));
    expect(onSelect).toHaveBeenCalledWith('vault://kv/max/tether/api#token');
    expect(onClose).toHaveBeenCalled();

    await click(button(view.container, 'Refresh'));
    expect(vault.listKeys).toHaveBeenLastCalledWith('kv', 'max/tether');

    await click(button(view.container, '← Up'));
    expect(browsing()).toBe('kv/max/');
    expect(button(view.container, '← Up').disabled).toBe(true);
  });

  it('browses the whole mount without an identity and never climbs above the root', async () => {
    vault.getConfig.mockResolvedValue({ mount: '' });
    vault.status.mockResolvedValue({ loggedIn: true });
    vault.listKeys.mockImplementation(async (_m: string, path: string) => (path === '' ? ['team/'] : ['inner/']));
    await render();
    expect(browsing()).toBe('secret//');
    expect(text()).not.toContain('scoped to your folder');
    await click(rowButton('team'));
    expect(browsing()).toBe('secret/team');
    await click(button(view.container, '← Up'));
    expect(browsing()).toBe('secret//');
  });

  it('shows empty folders, list errors and field errors', async () => {
    const { onClose } = await render();
    expect(text()).toContain('This folder is empty');

    vault.listKeys.mockRejectedValueOnce('permission denied');
    await click(button(view.container, 'Refresh'));
    expect(text()).toContain('permission denied');
    expect(text()).not.toContain('This folder is empty');

    vault.listKeys.mockResolvedValueOnce(['empty-secret', 'broken']);
    await click(button(view.container, 'Refresh'));
    await click(rowButton('empty-secret'));
    expect(text()).toContain('This secret has no fields.');

    vault.listFields.mockRejectedValueOnce(new Error('forbidden'));
    await click(rowButton('broken'));
    expect(text()).toContain('forbidden');

    vault.listFields.mockRejectedValueOnce('raw failure');
    await click(rowButton('broken'));
    expect(text()).toContain('raw failure');

    await click(view.container.querySelector<HTMLButtonElement>('.dialog-close')!);
    expect(onClose).toHaveBeenCalled();
  });

  it('shows loading states while requests are in flight', async () => {
    const keys = deferred<string[]>();
    vault.listKeys.mockReturnValueOnce(keys.promise);
    await render();
    expect(text()).toContain('Loading…');
    await act(async () => keys.resolve(['s']));
    const fields = deferred<string[]>();
    vault.listFields.mockReturnValueOnce(fields.promise);
    await click(rowButton('s'));
    expect(text()).toContain('Loading fields…');
    await act(async () => fields.resolve(['f']));
    expect(text()).not.toContain('Loading fields');
  });

  it('ignores the config answer when closed before it arrives', async () => {
    const status = deferred<{ loggedIn: boolean }>();
    vault.status.mockReturnValueOnce(status.promise);
    await render();
    await render(false);
    await act(async () => status.resolve({ loggedIn: true }));
    expect(vault.listKeys).not.toHaveBeenCalled();
  });
});

describe('MigrateToVaultDialog', () => {
  const secrets: VaultPlaintextSecret[] = [
    { source: 'sshPassword', sourceId: 'env-1', displayName: 'VM password', suggestedRef: 'vault://kv/max/tether/ssh/vm#password' },
    { source: 'envVar', key: 'API_KEY', displayName: 'API_KEY', suggestedRef: 'vault://kv/max/tether/env#API_KEY' },
  ];

  async function render(isOpen = true) {
    const onClose = vi.fn();
    await view.render(React.createElement(MigrateToVaultDialog, { isOpen, onClose }));
    return onClose;
  }
  const inputs = () => [...view.container.querySelectorAll<HTMLInputElement>('input.form-input')];
  const migrateButtons = () => [...view.container.querySelectorAll<HTMLButtonElement>('.form-btn--primary')];

  it('renders nothing while closed', async () => {
    await render(false);
    expect(view.container.innerHTML).toBe('');
    expect(vault.listPlaintext).not.toHaveBeenCalled();
  });

  it('reports when there is nothing to migrate', async () => {
    const onClose = await render();
    expect(text()).toContain('No plaintext secrets found');
    await click(button(view.container, 'Close'));
    expect(onClose).toHaveBeenCalled();
  });

  it.each([
    [new Error('scan blew up'), 'Failed to scan: scan blew up'],
    ['plain failure', 'Failed to scan: plain failure'],
  ])('shows a scan failure (%s)', async (error, message) => {
    vault.listPlaintext.mockRejectedValue(error);
    await render();
    expect(text()).toContain(message);
    expect(text()).not.toContain('No plaintext secrets found');
  });

  it('shows progress while scanning', async () => {
    const list = deferred<VaultPlaintextSecret[]>();
    vault.listPlaintext.mockReturnValue(list.promise);
    await render();
    expect(text()).toContain('Scanning for plaintext secrets');
    await act(async () => list.resolve([]));
    expect(text()).not.toContain('Scanning');
  });

  it('migrates each secret, edits targets and recovers from errors', async () => {
    vault.listPlaintext.mockResolvedValue(secrets);
    await render();
    expect(inputs().map(i => i.value)).toEqual(secrets.map(s => s.suggestedRef));

    await change(inputs()[1], 'not-a-ref');
    expect(migrateButtons()[1].disabled).toBe(true);
    await change(inputs()[1], 'vault://kv/custom#API_KEY');

    vault.migrateSecret.mockRejectedValueOnce(new Error('write denied'));
    await click(migrateButtons()[1]);
    expect(text()).toContain('write denied');
    await change(inputs()[1], 'vault://kv/other#API_KEY');
    expect(text()).not.toContain('write denied');

    vault.migrateSecret.mockRejectedValueOnce('string error');
    await click(migrateButtons()[1]);
    expect(text()).toContain('string error');

    const pending = deferred<void>();
    vault.migrateSecret.mockReturnValueOnce(pending.promise);
    await click(migrateButtons()[0]);
    expect(migrateButtons()[0].textContent).toBe('Migrating…');
    expect(inputs()[0].disabled).toBe(true);
    await act(async () => pending.resolve());
    expect(migrateButtons()[0].textContent).toBe('Migrated');
    expect(text()).toContain('Stored at vault://kv/max/tether/ssh/vm#password');
    expect(vault.migrateSecret).toHaveBeenLastCalledWith({
      source: 'sshPassword', sourceId: 'env-1', key: undefined, targetRef: 'vault://kv/max/tether/ssh/vm#password',
    });
    expect(button(view.container, 'Close')).toBeDefined();

    await click(migrateButtons()[1]);
    expect(vault.migrateSecret).toHaveBeenLastCalledWith({
      source: 'envVar', sourceId: undefined, key: 'API_KEY', targetRef: 'vault://kv/other#API_KEY',
    });
    expect(button(view.container, 'Done')).toBeDefined();
  });

  it('clears rows when closed and rescans on reopen', async () => {
    vault.listPlaintext.mockResolvedValue(secrets);
    await render();
    expect(inputs()).toHaveLength(2);
    await render(false);
    await render();
    expect(vault.listPlaintext).toHaveBeenCalledTimes(2);
  });
});
