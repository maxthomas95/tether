import { useCallback, useEffect, useRef, useState } from 'react';
import type { RemoteFolderListing } from '../../shared/types';
import { extractErrorMessage } from '../utils/errors';
import { folderQueries, type FolderQuery } from '../utils/remote-path';

/** Long enough to skip the folders passed through while typing a path. */
const TYPING_PAUSE_MS = 250;

export interface ShownFolder extends FolderQuery { listing: RemoteFolderListing }

interface Options {
  environmentId: string;
  /** Coder only. */
  workspace: string;
  /** What is in the folder box. */
  text: string;
  runsAsRoot: boolean;
  enabled: boolean;
}

/** The folder list for the text in the folder box. Keeps showing the last one while the next loads. */
export function useRemoteFolders({ environmentId, workspace, text, runsAsRoot, enabled }: Options) {
  const [shown, setShown] = useState<ShownFolder | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const machine = JSON.stringify([environmentId, workspace]);
  /** Listings of this machine by folder, for as long as the picker is open. Null: no such folder. */
  const cache = useRef({ machine, listings: new Map<string, RemoteFolderListing | null>() });

  useEffect(() => { setShown(null); setError(null); }, [machine]);

  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    if (cache.current.machine !== machine) cache.current = { machine, listings: new Map() };
    const { listings } = cache.current;
    let active = true;

    const list = async (folder: string) => {
      const known = listings.get(folder);
      if (known !== undefined) return known;
      const listing = await globalThis.electronAPI.remoteFolders.list(environmentId, workspace, folder);
      listings.set(folder, listing);
      return listing;
    };
    const load = async () => {
      try {
        for (const query of folderQueries(text, runsAsRoot)) {
          const listing = await list(query.folder);
          if (!active) return;
          if (listing) { setShown({ ...query, listing }); break; }
        }
        setError(null);
      } catch (reason) {
        if (active) setError(extractErrorMessage(reason));
      } finally {
        if (active) setLoading(false);
      }
    };

    setLoading(true);
    const isKnown = listings.has(folderQueries(text, runsAsRoot)[0].folder);
    const timer = setTimeout(() => { void load(); }, isKnown || listings.size === 0 ? 0 : TYPING_PAUSE_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [enabled, machine, environmentId, workspace, text, runsAsRoot, attempt]);

  const retry = useCallback(() => setAttempt(n => n + 1), []);
  return { shown, loading, error, retry };
}
