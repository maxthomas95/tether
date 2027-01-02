import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { app } from 'electron';
import type { AttachmentItem } from '../../shared/types';
import { quotePosixShellArg } from '../../shared/shell-quote';
import { getEnvironment } from '../db/environment-repo';
import type { Session } from '../session/session-manager';
import { remoteShells } from './remote-shell';
import { KEEP_DAYS, uploadFile } from './upload';

const MAX_NAME_LENGTH = 80;
const FOLDER_RE = /^20\d{6}-\d{6}-[0-9a-f]{6}$/;

/** One folder per file, so the file itself keeps the name the user knows. */
export function uploadFolder(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `${stamp}-${crypto.randomBytes(3).toString('hex')}`;
}

/** A name that needs no quoting anywhere and cannot leave its folder. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const clean = base.normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+/, '');
  if (!clean) return 'file';
  const extension = path.posix.extname(clean).slice(0, 16);
  return clean.slice(0, clean.length - extension.length).slice(0, MAX_NAME_LENGTH - extension.length) + extension;
}

/** The path as it would be dropped on a terminal: quoted only when it needs to be. */
export function terminalPath(file: string, platform: NodeJS.Platform | 'remote' = process.platform): string {
  if (platform === 'win32') return /[^\w.:\\/~+@=-]/.test(file) ? `"${file}"` : file;
  return /[^\p{L}\p{N}_./~+@=:,-]/u.test(file) ? quotePosixShellArg(file) : file;
}

async function removeOldCopies(base: string): Promise<void> {
  const limit = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  for (const entry of await fs.readdir(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || !FOLDER_RE.test(entry.name)) continue;
    const folder = path.join(base, entry.name);
    if ((await fs.stat(folder)).mtimeMs < limit) await fs.rm(folder, { recursive: true, force: true });
  }
}

/** A pasted picture has no file yet; a dropped file is used where it is. */
async function saveLocally(item: AttachmentItem): Promise<string> {
  if (item.path) return item.path;
  const base = path.join(app.getPath('temp'), 'tether-uploads');
  const folder = path.join(base, uploadFolder());
  await fs.mkdir(folder, { recursive: true });
  await removeOldCopies(base).catch(() => { /* next time */ });
  const file = path.join(folder, safeFileName(item.name));
  await fs.writeFile(file, item.data ?? new Uint8Array());
  return file;
}

/**
 * Put a file where the session's CLI can read it, and return the text to paste
 * for it. Nothing is copied for a local session that already has the file.
 */
export async function deliverAttachment(
  session: Pick<Session, 'environmentId' | 'workingDir'>,
  item: AttachmentItem,
  options: { onProgress?: (sent: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<string> {
  if (!item.path && !item.data) throw new Error('There is nothing to copy');
  if (item.path && !path.isAbsolute(item.path)) throw new Error('The file has no usable path');
  const env = session.environmentId ? getEnvironment(session.environmentId) : null;
  if (!env || env.type === 'local') return terminalPath(await saveLocally(item));

  const workspace = env.type === 'coder' ? session.workingDir.split('::')[0] : '';
  // Opened once, so the size that is announced and the bytes that follow belong to one file.
  const handle = item.path ? await fs.open(item.path, 'r') : null;
  try {
    const stat = await handle?.stat();
    if (stat && !stat.isFile()) throw new Error('Only files can be copied, not folders');
    const size = stat?.size ?? item.data!.byteLength;
    const remotePath = await remoteShells.use(env.id, workspace, shell => uploadFile(shell, {
      folder: uploadFolder(),
      name: safeFileName(item.name),
      size,
      content: fileContent(handle, item.data, size),
    }, { signal: options.signal, onProgress: sent => options.onProgress?.(Math.min(sent, size), size) }));
    return terminalPath(remotePath, 'remote');
  } finally {
    await handle?.close().catch(() => { /* already closed */ });
  }
}

function fileContent(handle: fs.FileHandle | null, data: Uint8Array | undefined, size: number): Readable {
  if (!handle) return Readable.from([Buffer.from(data!)]);
  // `end` is inclusive, so an empty file has nothing to read at all.
  return size === 0 ? Readable.from([]) : handle.createReadStream({ autoClose: false, start: 0, end: size - 1 });
}
