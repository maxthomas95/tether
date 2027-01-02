import { IPC } from '../../shared/constants';
import { forgetProjectLaunch, listProjectLaunches, rememberProjectLaunch } from '../session/project-launches';
import { sessionManager } from '../session/session-manager';
import type { HandlerContext } from './helpers';
import { createTrustedIpc } from './trusted-ipc';

export function registerProjectHandlers(ctx: HandlerContext): void {
  const ipc = createTrustedIpc(ctx.mainWindow);
  ipc.handle(IPC.PROJECTS_LIST, () => listProjectLaunches());
  ipc.handle(IPC.PROJECTS_REMEMBER, (_event, sessionId: string) => {
    const session = sessionManager.getSession(sessionId);
    if (session) rememberProjectLaunch(session.toInfo());
    return listProjectLaunches();
  });
  ipc.handle(IPC.PROJECTS_FORGET, (_event, environmentId: string | undefined, workingDir: string) => {
    forgetProjectLaunch(environmentId, workingDir);
    return listProjectLaunches();
  });
}
