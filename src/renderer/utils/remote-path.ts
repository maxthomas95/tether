/** Paths on a remote machine, always POSIX, in the notation the user typed (`~/app` stays `~/app`). */

const isAbsolute = (path: string) => path.startsWith('/');
const isHomeRelative = (path: string) => path === '~' || path.startsWith('~/');

function withoutTrailingSlash(path: string): string {
  let end = path.length;
  while (end > 1 && path[end - 1] === '/') end--;
  return path.slice(0, end);
}

export function joinRemote(folder: string, name: string): string {
  return folder === '/' ? `/${name}` : `${withoutTrailingSlash(folder)}/${name}`;
}

/** The folder above, or null at the top. `home` resolves the step out of `~`. */
export function parentRemote(folder: string, home: string): string | null {
  const path = folder === '~' ? withoutTrailingSlash(home) : withoutTrailingSlash(folder);
  if (path === '/') return null;
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

export interface FolderQuery {
  folder: string;
  /** Show only folders that start with this, while a name is being typed. */
  filter: string;
}

/**
 * What to list for the text in the folder box, best first: the folder itself,
 * or else its parent, narrowed to the part typed so far. Text that is no remote
 * path yet lists the home folder. So does `~` when the session runs as root:
 * files are read as the sign-in user, whose home is a different one.
 */
export function folderQueries(text: string, runsAsRoot: boolean): FolderQuery[] {
  const path = withoutTrailingSlash(text.trim());
  if (!isAbsolute(path) && (runsAsRoot || !isHomeRelative(path))) return [{ folder: '~', filter: '' }];
  const exact = { folder: path, filter: '' };
  const slash = path.lastIndexOf('/');
  if (path === '/' || slash < 0) return [exact];
  return [exact, { folder: path.slice(0, slash) || '/', filter: path.slice(slash + 1) }];
}

/** Hidden folders appear once the user starts typing a dot. */
export function matchingFolders<T extends { name: string }>(folders: readonly T[], filter: string): T[] {
  const wanted = filter.toLowerCase();
  return folders.filter(({ name }) => name.toLowerCase().startsWith(wanted) && (wanted.startsWith('.') || !name.startsWith('.')));
}

/** `workspace::folder`, the way a Coder session stores where it runs. */
export function splitCoderDirectory(directory: string): { workspace: string; folder: string } {
  const at = directory.indexOf('::');
  return at < 0 ? { workspace: directory, folder: '' } : { workspace: directory.slice(0, at), folder: directory.slice(at + 2) };
}

export function joinCoderDirectory(workspace: string, folder: string): string {
  return workspace && folder ? `${workspace}::${folder}` : workspace;
}
