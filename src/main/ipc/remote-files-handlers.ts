import { IPC } from '../../shared/constants';
import type { AttachmentItem, RemoteFolderListing } from '../../shared/types';
import { getEnvironment } from '../db/environment-repo';
import { deliverAttachment } from '../remote-files/attachment-service';
import { lastReply } from '../remote-files/last-reply';
import { listFolders } from '../remote-files/list-folders';
import { remoteShells } from '../remote-files/remote-shell';
import { sessionManager } from '../session/session-manager';
import type { HandlerContext } from './helpers';
import { createTrustedIpc } from './trusted-ipc';

/** Often enough for a smooth bar, without a message per network packet. */
const PROGRESS_INTERVAL_MS = 100;

export function registerRemoteFilesHandlers(ctx: HandlerContext): void {
  const ipc = createTrustedIpc(ctx.mainWindow);
  const transfers = new Map<string, AbortController>();

  ipc.handle(IPC.ATTACHMENT_DELIVER, async (_event, transferId: string, sessionId: string, item: AttachmentItem): Promise<string> => {
    const session = sessionManager.getSession(sessionId);
    if (!session || session.state === 'stopped' || session.state === 'dead') throw new Error('The session is not running');
    const controller = new AbortController();
    transfers.set(transferId, controller);
    let lastProgress = 0;
    try {
      return await deliverAttachment(session, item, {
        signal: controller.signal,
        onProgress: (sent, total) => {
          const now = Date.now();
          if (sent < total && now - lastProgress < PROGRESS_INTERVAL_MS) return;
          lastProgress = now;
          ctx.send(IPC.ATTACHMENT_PROGRESS, transferId, sent, total);
        },
      });
    } finally {
      transfers.delete(transferId);
    }
  });

  ipc.on(IPC.ATTACHMENT_CANCEL, (_event, transferId: string) => transfers.get(transferId)?.abort());

  ipc.handle(IPC.SESSION_LAST_REPLY, async (_event, sessionId: string): Promise<string | null> => {
    const session = sessionManager.getSession(sessionId);
    return session ? lastReply(session) : null;
  });

  ipc.handle(IPC.REMOTE_FOLDERS_LIST, async (_event, environmentId: string, workspace: string, folder: string): Promise<RemoteFolderListing | null> => {
    const type = getEnvironment(environmentId)?.type;
    if (type !== 'ssh' && type !== 'coder') throw new Error('This environment is not a remote machine');
    return remoteShells.use(environmentId, type === 'coder' ? workspace : '', shell => listFolders(shell, folder));
  });
}
