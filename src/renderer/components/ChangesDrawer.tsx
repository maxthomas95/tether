import { useCallback, useEffect, useState } from 'react';
import type { SessionDiffFile, SessionDiffMode, SessionGitDiff } from '../../shared/workflows';
import '../styles/changes-drawer.css';

interface ChangesDrawerProps {
  sessionId: string;
  sessionLabel: string;
  showHeader?: boolean;
  onClose: () => void;
}

function patchLineClass(line: string): string {
  if (line.startsWith('@@')) return 'changes-patch-line changes-patch-line--hunk';
  if (line.startsWith('+') && !line.startsWith('+++')) return 'changes-patch-line changes-patch-line--add';
  if (line.startsWith('-') && !line.startsWith('---')) return 'changes-patch-line changes-patch-line--del';
  return 'changes-patch-line';
}

function statusClass(status: SessionDiffFile['status']): string {
  return status === '?' ? 'changes-status changes-status--untracked' : `changes-status changes-status--${status}`;
}

function DiffFileCard({
  file,
  expanded,
  onToggle,
}: Readonly<{ file: SessionDiffFile; expanded: boolean; onToggle: () => void }>) {
  const lines = expanded && file.patch ? file.patch.split('\n') : [];
  return (
    <div className="changes-file">
      <button type="button" className="changes-file-head" onClick={onToggle} aria-expanded={expanded}>
        <span className="changes-file-path" title={file.path}>
          <span className={statusClass(file.status)}>{file.status}</span>
          {file.path}
        </span>
        <span>
          {file.binary ? (
            <span className="form-hint">binary</span>
          ) : (
            <>
              {file.additions > 0 && <span className="changes-stat-add">+{file.additions}</span>}
              {file.deletions > 0 && <span className="changes-stat-del">-{file.deletions}</span>}
            </>
          )}
        </span>
      </button>
      {expanded && (
        <div className="changes-patch">
          {lines.length > 0 ? (
            lines.map((line, idx) => (
              <div key={`${file.path}:${idx}`} className={patchLineClass(line)}>{line || ' '}</div>
            ))
          ) : (
            <div className="changes-empty">No diff preview available.</div>
          )}
          {file.truncated && (
            <div className="changes-empty">Patch truncated to keep the drawer responsive.</div>
          )}
        </div>
      )}
    </div>
  );
}

export function ChangesDrawer({ sessionId, sessionLabel, showHeader = true, onClose }: Readonly<ChangesDrawerProps>) {
  const [mode, setMode] = useState<SessionDiffMode>('since-launch');
  const [diff, setDiff] = useState<SessionGitDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const refresh = useCallback(async (nextMode: SessionDiffMode) => {
    setLoading(true);
    try {
      const result = await window.electronAPI.session.gitDiff(sessionId, nextMode);
      setDiff(result);
    } catch {
      setDiff({
        isRepo: false,
        mode: nextMode,
        branch: null,
        headCommit: null,
        baseCommit: null,
        commitsSinceLaunch: 0,
        totalAdditions: 0,
        totalDeletions: 0,
        files: [],
        truncated: false,
        error: 'Could not read git changes for this session.',
      });
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    setCollapsed(new Set());
    void refresh(mode);
  }, [mode, refresh]);

  const toggleFile = (filePath: string) => {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  const handleCopyDiff = async () => {
    if (!diff || diff.files.length === 0) return;
    const text = diff.files.map(f => f.patch || `# ${f.status} ${f.path}`).join('\n\n');
    await window.electronAPI.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const commitWord = diff?.commitsSinceLaunch === 1 ? 'commit' : 'commits';
  const sinceLabel = diff && diff.commitsSinceLaunch > 0
    ? `Since launch (${diff.commitsSinceLaunch} ${commitWord} + tree)`
    : 'Since launch';

  return (
    <div className="changes-drawer">
      {showHeader && (
        <div className="changes-drawer-header">
          <span className="changes-drawer-title">Changes — {sessionLabel}</span>
          <button type="button" className="icon-button" aria-label="Close changes drawer" onClick={onClose}>&times;</button>
        </div>
      )}

      <div className="changes-drawer-toolbar">
        <div className="changes-seg" role="group" aria-label="Diff range">
          <button
            type="button"
            className={mode === 'since-launch' ? 'active' : ''}
            onClick={() => setMode('since-launch')}
          >
            {sinceLabel}
          </button>
          <button
            type="button"
            className={mode === 'working' ? 'active' : ''}
            onClick={() => setMode('working')}
          >
            Working tree
          </button>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="form-btn"
            disabled={!diff || diff.files.length === 0}
            onClick={() => { void handleCopyDiff(); }}
          >
            {copied ? 'Copied' : 'Copy diff'}
          </button>
          <button
            type="button"
            className="form-btn"
            disabled={loading}
            onClick={() => { void refresh(mode); }}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {diff?.isRepo && (
        <div className="changes-drawer-meta">
          <span>
            {diff.branch ?? 'detached'}
            {diff.baseCommit ? ` · base ${diff.baseCommit.slice(0, 7)}` : ''}
          </span>
          <span>
            <span className="changes-stat-add">+{diff.totalAdditions}</span>
            <span className="changes-stat-del">-{diff.totalDeletions}</span>
          </span>
        </div>
      )}

      <div className="changes-drawer-list">
        {loading && !diff && <output className="changes-empty">Reading git diff…</output>}
        {diff?.error && <div className="changes-empty">{diff.error}</div>}
        {diff && !diff.error && !diff.isRepo && (
          <div className="changes-empty">This session's folder is not a Git repository.</div>
        )}
        {diff?.isRepo && diff.files.length === 0 && (
          <div className="changes-empty">No changes detected in this range.</div>
        )}
        {diff?.isRepo && diff.files.map(file => (
          <DiffFileCard
            key={file.path}
            file={file}
            expanded={!collapsed.has(file.path)}
            onToggle={() => toggleFile(file.path)}
          />
        ))}
        {diff?.truncated && (
          <div className="changes-empty">Some files or hunks were truncated to stay within the drawer size limit.</div>
        )}
      </div>
    </div>
  );
}
