import { useEffect, useState, type KeyboardEvent } from 'react';
import { useRemoteFolders } from '../../hooks/useRemoteFolders';
import { folderName } from '../../utils/launcher';
import { joinRemote, matchingFolders, parentRemote } from '../../utils/remote-path';
import { Icon } from '../Icon';

interface RemoteFolderPickerProps {
  environmentId: string;
  /** Coder only. */
  workspace?: string;
  value: string;
  onChange: (folder: string) => void;
  /** Folders used on this machine before, most recent first. */
  recent: readonly string[];
  /** The session runs as root, while folders are read as the sign-in user. */
  runsAsRoot?: boolean;
  /** Connect as soon as the picker appears, instead of when asked. */
  autoConnect: boolean;
}

const MAX_RECENT = 6;
const MAX_ROWS = 300;

function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
  const index = rows.indexOf(document.activeElement as HTMLButtonElement);
  event.preventDefault();
  rows[Math.min(Math.max(index + step, 0), rows.length - 1)]?.focus();
}

/** Recent folders and a folder list for a machine the system file dialog cannot see. */
export function RemoteFolderPicker({
  environmentId, workspace = '', value, onChange, recent, runsAsRoot = false, autoConnect,
}: Readonly<RemoteFolderPickerProps>) {
  const [asked, setAsked] = useState(false);
  useEffect(() => setAsked(false), [environmentId, workspace]);
  const enabled = autoConnect || asked;
  const { shown, loading, error, retry } = useRemoteFolders({ environmentId, workspace, text: value, runsAsRoot, enabled });

  const folders = shown ? matchingFolders(shown.listing.folders, shown.filter) : [];
  // As root, ~ would mean another home than the one listed here.
  const base = shown && (runsAsRoot ? shown.listing.path : shown.folder);
  const parent = shown && base && !shown.filter ? parentRemote(base, shown.listing.home) : null;

  return (
    <div className="folder-picker">
      {recent.length > 0 && (
        <div className="folder-picker-recent">
          <span className="form-hint">Recent here</span>
          {recent.slice(0, MAX_RECENT).map(folder => (
            <button key={folder} type="button" className={`repo-picker-item ${value === folder ? 'repo-picker-item--selected' : ''}`}
              aria-pressed={value === folder} title={folder} onClick={() => onChange(folder)}>
              {folderName(folder, 'ssh', '')}
            </button>
          ))}
        </div>
      )}
      {!enabled && <button type="button" className="form-btn" onClick={() => setAsked(true)}>Browse folders</button>}
      {enabled && error && (
        <div className="folder-picker-note" role="alert">
          Could not read the folders on this machine: {error} <button type="button" className="form-link" onClick={retry}>Try again</button>
        </div>
      )}
      {enabled && !error && !shown && <div className="folder-picker-note" role="status">Reading folders…</div>}
      {enabled && !error && shown && base && (
        <>
          <fieldset className="folder-picker-list" aria-label={`Folders in ${base}`} aria-busy={loading} onKeyDown={moveFocus}>
            {parent && (
              <button type="button" className="folder-picker-row" onClick={() => onChange(parent)}>
                <Icon name="folder" /><span className="folder-picker-name">Up one folder</span>
              </button>
            )}
            {folders.slice(0, MAX_ROWS).map(({ name, isRepo }) => (
              <button key={name} type="button" className="folder-picker-row" onClick={() => onChange(joinRemote(base, name))}>
                <Icon name="folder" /><span className="folder-picker-name">{name}</span>
                {isRepo && <span className="form-hint">Git repository</span>}
              </button>
            ))}
            {folders.length === 0 && (
              <div className="folder-picker-note">{shown.filter ? `No folder in ${base} starts with “${shown.filter}”.` : 'No folders in here.'}</div>
            )}
            {folders.length > MAX_ROWS && <div className="folder-picker-note">{folders.length - MAX_ROWS} more. Type a name to find one.</div>}
          </fieldset>
          {runsAsRoot && <span className="form-hint">Shows what your sign-in user can open. The session itself runs as root, so ~ is root’s home folder.</span>}
        </>
      )}
    </div>
  );
}
