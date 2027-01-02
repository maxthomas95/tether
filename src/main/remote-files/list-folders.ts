import type { RemoteFolderListing } from '../../shared/types';
import { OUTPUT_MARKER, type RemoteShell } from './remote-shell';

const MAX_FOLDERS = 2000;

/** Argument: an absolute path, `~` or `~/…`. Prints home, the folder itself, then one line per subfolder. */
export const LIST_SCRIPT = [
  'unset CDPATH',
  'case "$1" in "~") p="$HOME";; "~/"*) p="$HOME/${1#??}";; *) p="$1";; esac',
  `cd -- "$p" 2>/dev/null || { printf "%s\\n" ${OUTPUT_MARKER}; exit 0; }`,
  `printf "%s\\n" ${OUTPUT_MARKER} "$HOME" "$PWD"`,
  'n=0',
  `for d in */ .[!.]*/; do d="\${d%/}"; [ -d "$d" ] || continue; n=$((n+1)); [ "$n" -le ${MAX_FOLDERS} ] || break; `
    + 'g=0; [ -e "$d/.git" ] && g=1; printf "%s %s\\n" "$g" "$d"; done',
].join('; ');

/** `null` when the folder does not exist or cannot be opened. */
export async function listFolders(shell: RemoteShell, folder: string): Promise<RemoteFolderListing | null> {
  const wanted = folder.trim() || '~';
  if (!/^(?:\/|~$|~\/)/.test(wanted)) throw new Error('Start the path with / or ~');
  const [home, path, ...lines] = (await shell.run(LIST_SCRIPT, [wanted])).split('\n');
  if (!home || !path) return null;
  const folders = lines
    .filter(line => /^[01] ./.test(line))
    .map(line => ({ name: line.slice(2), isRepo: line.startsWith('1') }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return { home, path, folders };
}
