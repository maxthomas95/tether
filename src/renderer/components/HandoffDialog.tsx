import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CLI_TOOL_REGISTRY, type CliToolId } from '../../shared/cli-tools';
import type { SessionHandoffContext } from '../../shared/workflows';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import {
  HANDOFF_CLI_CHOICES,
  buildHandoffPrompt,
  pickDefaultHandoffCli,
} from '../utils/handoff';
import '../styles/workflows.css';

export interface HandoffLaunchRequest {
  sourceSessionId: string;
  targetCli: Exclude<CliToolId, 'custom'>;
  environmentId: string | null;
  workingDir: string;
  createWorktreeBranch?: string;
  openSplit: boolean;
  prompt: string;
}

interface HandoffDialogProps {
  sessionId: string;
  sessionLabel: string;
  sourceCli: CliToolId;
  onLaunch: (request: HandoffLaunchRequest) => Promise<void>;
  onClose: () => void;
}

function HandoffContextChecks({
  context,
  includeGitStatus,
  includeLastReply,
  includeDiffStat,
  onToggleGitStatus,
  onToggleLastReply,
  onToggleDiffStat,
}: Readonly<{
  context: SessionHandoffContext;
  includeGitStatus: boolean;
  includeLastReply: boolean;
  includeDiffStat: boolean;
  onToggleGitStatus: (checked: boolean) => void;
  onToggleLastReply: (checked: boolean) => void;
  onToggleDiffStat: (checked: boolean) => void;
}>) {
  const commitSuffix = context.commitsSinceLaunch > 0
    ? ` · ${context.commitsSinceLaunch} commits since launch`
    : '';
  const gitSubtitle = context.isGitRepo
    ? `${context.gitBranch ?? 'detached'}${commitSuffix}`
    : 'Not a Git repository';
  const replySubtitle = context.lastReply
    ? context.lastReply.slice(0, 120)
    : 'No readable assistant reply available';
  const diffSubtitle = context.diffStat
    ? `${context.diffStat.split('\n').length} changed file(s)`
    : 'No diff stat available';

  return (
    <div className="workflow-check-list">
      <label className={`workflow-check-card ${context.isGitRepo ? '' : 'workflow-check-card--disabled'}`}>
        <input
          type="checkbox"
          checked={includeGitStatus && context.isGitRepo}
          disabled={!context.isGitRepo}
          onChange={e => onToggleGitStatus(e.target.checked)}
        />
        <div className="workflow-check-card__body">
          <div className="workflow-check-card__title">Git branch, status &amp; commits since launch</div>
          <div className="workflow-check-card__meta">{gitSubtitle}</div>
        </div>
      </label>

      <label className={`workflow-check-card ${context.lastReply ? '' : 'workflow-check-card--disabled'}`}>
        <input
          type="checkbox"
          checked={includeLastReply && Boolean(context.lastReply)}
          disabled={!context.lastReply}
          onChange={e => onToggleLastReply(e.target.checked)}
        />
        <div className="workflow-check-card__body">
          <div className="workflow-check-card__title">Last assistant reply</div>
          <div className="workflow-check-card__meta">{replySubtitle}</div>
        </div>
      </label>

      <label className={`workflow-check-card ${context.diffStat ? '' : 'workflow-check-card--disabled'}`}>
        <input
          type="checkbox"
          checked={includeDiffStat && Boolean(context.diffStat)}
          disabled={!context.diffStat}
          onChange={e => onToggleDiffStat(e.target.checked)}
        />
        <div className="workflow-check-card__body">
          <div className="workflow-check-card__title">Compact diff summary</div>
          <div className="workflow-check-card__meta">{diffSubtitle}</div>
        </div>
      </label>
    </div>
  );
}

export function HandoffDialog({
  sessionId,
  sessionLabel,
  sourceCli,
  onLaunch,
  onClose,
}: Readonly<HandoffDialogProps>) {
  const formId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [context, setContext] = useState<SessionHandoffContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [targetCli, setTargetCli] = useState<Exclude<CliToolId, 'custom'>>(() => pickDefaultHandoffCli(sourceCli));
  const [placement, setPlacement] = useState<'same' | 'worktree'>('same');
  const [worktreeBranch, setWorktreeBranch] = useState('');
  const [includeGitStatus, setIncludeGitStatus] = useState(true);
  const [includeLastReply, setIncludeLastReply] = useState(true);
  const [includeDiffStat, setIncludeDiffStat] = useState(false);
  const [note, setNote] = useState('');
  const [openSplit, setOpenSplit] = useState(true);
  const [copied, setCopied] = useState(false);
  const [launching, setLaunching] = useState(false);

  useEscapeKey(onClose, true);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    window.electronAPI.session.getHandoffContext(sessionId)
      .then(ctx => {
        if (!active) return;
        if (!ctx) {
          setError('Session is no longer available.');
          return;
        }
        setContext(ctx);
        setIncludeGitStatus(ctx.isGitRepo);
        setIncludeLastReply(Boolean(ctx.lastReply));
        setIncludeDiffStat(Boolean(ctx.diffStat));
      })
      .catch(err => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Could not load session handoff context.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [sessionId]);

  const prompt = useMemo(() => (
    context
      ? buildHandoffPrompt(context, { includeGitStatus, includeLastReply, includeDiffStat, note })
      : ''
  ), [context, includeGitStatus, includeLastReply, includeDiffStat, note]);

  const canWorktree = Boolean(context && context.environmentType === 'local' && context.isGitRepo);
  const needsBranch = placement === 'worktree' && !worktreeBranch.trim();

  const handleCopyOnly = async () => {
    if (!prompt) return;
    await window.electronAPI.clipboard.writeText(prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleLaunch = async () => {
    if (!context || launching || needsBranch) return;
    setLaunching(true);
    setError(null);
    try {
      await onLaunch({
        sourceSessionId: sessionId,
        targetCli,
        environmentId: context.environmentId,
        workingDir: context.workingDir,
        ...(placement === 'worktree' && canWorktree ? { createWorktreeBranch: worktreeBranch.trim() } : {}),
        openSplit,
        prompt,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not launch handoff session.');
      setLaunching(false);
    }
  };

  return (
    <div className="dialog-overlay">
      <div
        ref={dialogRef}
        className="dialog workflow-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Hand off session: ${sessionLabel}`}
      >
        <div className="dialog-header">
          <span>Hand off to another CLI — {sessionLabel}</span>
          <button type="button" className="dialog-close" aria-label="Close dialog" onClick={onClose}>&times;</button>
        </div>

        <div className="dialog-body">
          {loading && <output className="form-hint">Gathering git status and last reply…</output>}
          {error && <p className="form-hint" style={{ color: 'var(--status-dead)' }}>{error}</p>}

          {context && (
            <>
              <div className="workflow-row">
                <div className="form-group">
                  <label className="form-label" htmlFor={`${formId}-cli`}>Target CLI</label>
                  <select
                    id={`${formId}-cli`}
                    className="form-input"
                    value={targetCli}
                    onChange={e => setTargetCli(e.target.value as Exclude<CliToolId, 'custom'>)}
                  >
                    {HANDOFF_CLI_CHOICES.map(id => (
                      <option key={id} value={id}>{CLI_TOOL_REGISTRY[id].displayName}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor={`${formId}-place`}>Placement ({context.environmentName})</label>
                  <select
                    id={`${formId}-place`}
                    className="form-input"
                    value={placement}
                    onChange={e => setPlacement(e.target.value as 'same' | 'worktree')}
                  >
                    <option value="same">Same folder ({context.workingDir})</option>
                    {canWorktree && <option value="worktree">New sibling git worktree…</option>}
                  </select>
                </div>
              </div>

              {placement === 'worktree' && canWorktree && (
                <div className="form-group">
                  <label className="form-label" htmlFor={`${formId}-branch`}>New worktree branch</label>
                  <input
                    id={`${formId}-branch`}
                    className="form-input"
                    value={worktreeBranch}
                    onChange={e => setWorktreeBranch(e.target.value)}
                    placeholder="review/handoff-branch"
                  />
                </div>
              )}

              <div className="form-group">
                <span className="form-label">Include in initial handoff prompt (opt-in)</span>
                <HandoffContextChecks
                  context={context}
                  includeGitStatus={includeGitStatus}
                  includeLastReply={includeLastReply}
                  includeDiffStat={includeDiffStat}
                  onToggleGitStatus={setIncludeGitStatus}
                  onToggleLastReply={setIncludeLastReply}
                  onToggleDiffStat={setIncludeDiffStat}
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor={`${formId}-note`}>Your handoff note (optional)</label>
                <textarea
                  id={`${formId}-note`}
                  className="form-input"
                  rows={2}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  placeholder="What should the new CLI focus on?"
                />
              </div>

              <div className="form-group">
                <span className="form-label">Prompt preview (pasted into input ready for Enter — never auto-submitted)</span>
                <div className="workflow-preview">
                  {prompt || '(No context selected — starts a clean session)'}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="dialog-footer" style={{ justifyContent: 'space-between' }}>
          <label className="form-radio-label">
            <input type="checkbox" checked={openSplit} onChange={e => setOpenSplit(e.target.checked)} />
            Open side-by-side
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="form-btn" disabled={!prompt} onClick={() => { void handleCopyOnly(); }}>
              {copied ? 'Copied' : 'Copy prompt'}
            </button>
            <button
              type="button"
              className="form-btn form-btn--primary"
              disabled={!context || launching || needsBranch}
              onClick={() => { void handleLaunch(); }}
            >
              {launching ? 'Launching…' : 'Launch & paste prompt'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
