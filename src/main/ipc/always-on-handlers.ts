import { AlwaysOnService } from '../always-on/service';
import { IPC } from '../../shared/constants';
import type { CreateAlwaysOnOptions } from '../../shared/always-on';
import { sessionManager } from '../session/session-manager';
import { createTrustedIpc } from './trusted-ipc';
import type { HandlerContext } from './helpers';
import type { LaunchSession } from './session-handlers';

let service: AlwaysOnService | null = null;

/** Null until the handlers are registered and again once the app is quitting. */
export function getAlwaysOnService(): AlwaysOnService | null {
  return service;
}

export function disposeAlwaysOn(): void {
  service?.dispose();
  service = null;
}

export function registerAlwaysOnHandlers(ctx: HandlerContext, launch: LaunchSession): void {
  disposeAlwaysOn();
  const current = new AlwaysOnService({
    manager: sessionManager,
    launch,
    onChanged: sessions => ctx.send(IPC.ALWAYS_ON_CHANGED, sessions),
    onSession: (session, replacedId) => ctx.send(IPC.ALWAYS_ON_SESSION, session, replacedId),
  });
  service = current;

  const ipc = createTrustedIpc(ctx.mainWindow);
  ipc.handle(IPC.ALWAYS_ON_LIST, async () => current.list());
  ipc.handle(IPC.ALWAYS_ON_CREATE, async (_event, options: CreateAlwaysOnOptions) => current.create(options));
  ipc.handle(IPC.ALWAYS_ON_START_ALL, async () => current.startAll());
  ipc.handle(IPC.ALWAYS_ON_START, async (_event, id: string) => current.start(id));
  ipc.handle(IPC.ALWAYS_ON_STOP, async (_event, id: string) => current.stop(id));
  ipc.handle(IPC.ALWAYS_ON_RENAME, async (_event, id: string, name: string) => current.rename(id, name));
  ipc.handle(IPC.ALWAYS_ON_REMOVE, async (_event, id: string) => current.remove(id));
}
