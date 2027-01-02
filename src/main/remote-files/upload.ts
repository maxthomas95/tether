import { Transform, type Readable } from 'node:stream';
import { OUTPUT_MARKER, RemoteShellError, type RemoteShell } from './remote-shell';

/** Copies are for showing something to a CLI, so they do not stay around forever. */
export const KEEP_DAYS = 7;
/** A copy that moves nothing for this long has lost its connection. */
const STALL_MS = 30_000;

/**
 * Arguments: folder, file name, size in bytes. `head -c` stops by itself, so
 * this does not depend on the end of stdin reaching the remote side. Only
 * folders named the way Tether names them are ever cleaned up.
 */
export const UPLOAD_SCRIPT = [
  'umask 077',
  'base="${HOME:?}/.cache/tether/uploads"',
  'mkdir -p "$base/$1" || exit 11',
  `find "$base" -mindepth 1 -maxdepth 1 -type d -name "20[0-9][0-9][0-9][0-9][0-9][0-9]-*" -mtime +${KEEP_DAYS} -exec rm -rf {} + 2>/dev/null`,
  'cd "$base/$1" || exit 11',
  'head -c "$3" > "$2" || { rm -f "$2"; exit 12; }',
  '[ "$(wc -c < "$2" | tr -d " ")" = "$3" ] || { rm -f "$2"; exit 13; }',
  `printf "%s\\n" ${OUTPUT_MARKER} "$PWD/$2"`,
].join('; ');

const FAILURES: Record<number, string> = {
  11: 'Could not create ~/.cache/tether/uploads there',
  12: 'Could not write the file. The disk may be full',
  13: 'The file did not arrive complete',
};

export interface Upload {
  folder: string;
  name: string;
  size: number;
  content: Readable;
}

/** Returns the absolute path of the copy. */
export async function uploadFile(
  shell: RemoteShell,
  { folder, name, size, content }: Upload,
  { onProgress, signal }: { onProgress?: (sent: number) => void; signal?: AbortSignal } = {},
): Promise<string> {
  const stalled = new AbortController();
  let stallTimer = setTimeout(() => stalled.abort(), STALL_MS);
  let sent = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => stalled.abort(), STALL_MS);
      sent += chunk.length;
      onProgress?.(sent);
      done(null, chunk);
    },
  });
  content.on('error', error => counter.destroy(error));
  counter.on('close', () => content.destroy());
  try {
    const output = await shell.run(UPLOAD_SCRIPT, [folder, name, String(size)], {
      input: content.pipe(counter),
      signal: signal ? AbortSignal.any([signal, stalled.signal]) : stalled.signal,
      timeoutMs: 0,
    });
    const path = output.split('\n')[0];
    if (!path.startsWith('/')) throw new Error('The remote machine gave no path for the file');
    return path;
  } catch (error) {
    if (signal?.aborted) throw new Error('Cancelled');
    if (stalled.signal.aborted) throw new Error('The connection stopped responding');
    if (error instanceof RemoteShellError && error.code !== null && FAILURES[error.code]) throw new Error(FAILURES[error.code]);
    throw error;
  } finally {
    clearTimeout(stallTimer);
  }
}
