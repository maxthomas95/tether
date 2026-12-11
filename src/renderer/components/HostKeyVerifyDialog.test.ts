// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostVerifyRequest } from '../../shared/types';
import { HostKeyVerifyDialog } from './HostKeyVerifyDialog';
import { button, click, createView } from './visibility.test-helper';

let view: ReturnType<typeof createView>;
beforeEach(() => { view = createView(); });
afterEach(async () => { await view.dispose(); });

async function render(request: Partial<HostVerifyRequest> | null) {
  const onTrust = vi.fn();
  const onReject = vi.fn();
  await view.render(React.createElement(HostKeyVerifyDialog, {
    request: request && { host: 'vm.invalid', port: 22, keyHash: 'abc123', ...request } as HostVerifyRequest,
    onTrust, onReject,
  }));
  return { onTrust, onReject };
}

const text = () => view.container.textContent ?? '';

describe('HostKeyVerifyDialog', () => {
  it('renders nothing without a pending request', async () => {
    await render(null);
    expect(view.container.innerHTML).toBe('');
  });

  it('shows the target and an OpenSSH-style fingerprint', async () => {
    await render({ username: 'max', port: 2222 });
    expect(text()).toContain('max@vm.invalid:2222');
    expect(text()).toContain('SHA256:abc123');
    await render({ keyHash: 'SHA256:already' });
    expect(text()).toContain('vm.invalid:22');
    expect(text()).not.toContain('@vm.invalid');
    expect(text()).toContain('SHA256:already');
    expect(text()).not.toContain('SHA256:SHA256:');
  });

  it('trusts only from the explicit button', async () => {
    const { onTrust, onReject } = await render({});
    await click(button(view.container, 'Trust always'));
    expect(onTrust).toHaveBeenCalledTimes(1);
    expect(onReject).not.toHaveBeenCalled();
  });

  it('rejects from every way of dismissing it', async () => {
    const { onTrust, onReject } = await render({});
    await click(button(view.container, 'Reject'));
    await click(view.container.querySelector<HTMLButtonElement>('.dialog-close')!);
    await click(view.container.querySelector<HTMLElement>('.dialog-overlay')!);
    await click(view.container.querySelector<HTMLElement>('.dialog-body')!);
    await act(async () => {
      view.container.querySelector('.dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await act(async () => {
      view.container.querySelector('.dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    // Reject, close and backdrop once each; Escape reaches both the overlay handler and the
    // document-level Escape hook. A click inside the dialog and Enter do not reject.
    expect(onReject).toHaveBeenCalledTimes(5);
    expect(onTrust).not.toHaveBeenCalled();
  });
});
