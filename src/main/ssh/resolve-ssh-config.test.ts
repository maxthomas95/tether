import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveRef: vi.fn(async (ref: string) => `resolved:${ref}`),
  decrypt: vi.fn((raw: Record<string, unknown>) => (raw.encrypted ? { ...raw, password: 'decrypted-pw' } : raw)),
}));
vi.mock('../vault/vault-resolver', () => ({
  isVaultRef: (value: string) => value.startsWith('vault://'),
  resolveRef: mocks.resolveRef,
}));
vi.mock('../ipc/helpers', () => ({ decryptConfigPassword: mocks.decrypt }));

import { resolveSshConfig } from './resolve-ssh-config';

beforeEach(() => { mocks.resolveRef.mockClear(); });

describe('resolveSshConfig', () => {
  it('fills connection defaults and falls back to the SSH agent with no credentials', async () => {
    await expect(resolveSshConfig({})).resolves.toEqual({
      host: 'localhost', port: 22, username: 'root', privateKeyPath: undefined, useAgent: true, password: undefined, useSudo: false,
    });
  });

  it('keeps explicit connection settings and an explicit agent choice', async () => {
    await expect(resolveSshConfig({ host: 'vm', port: 2222, username: 'max', useAgent: false, useSudo: 1 })).resolves.toMatchObject({
      host: 'vm', port: 2222, username: 'max', useAgent: false, useSudo: true,
    });
  });

  it('uses a private key instead of the agent', async () => {
    await expect(resolveSshConfig({ host: 'vm', privateKeyPath: '~/.ssh/id' })).resolves.toMatchObject({ privateKeyPath: '~/.ssh/id', useAgent: false });
  });

  it('decrypts a stored password', async () => {
    await expect(resolveSshConfig({ host: 'vm', encrypted: true })).resolves.toMatchObject({ password: 'decrypted-pw', useAgent: false });
    expect(mocks.resolveRef).not.toHaveBeenCalled();
  });

  it('resolves a Vault password reference at connect time', async () => {
    await expect(resolveSshConfig({ host: 'vm', password: 'vault://kv/ssh#pw' })).resolves.toMatchObject({ password: 'resolved:vault://kv/ssh#pw', useAgent: false });
  });

  it('fails the connection when Vault cannot resolve the password', async () => {
    mocks.resolveRef.mockRejectedValueOnce(new Error('Vault sealed'));
    await expect(resolveSshConfig({ password: 'vault://kv/ssh#pw' })).rejects.toThrow('Vault sealed');
  });
});
