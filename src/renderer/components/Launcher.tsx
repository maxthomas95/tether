import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type { CliToolId } from '../../shared/types';
import type { TranscriptSearchHit } from '../../shared/workflows';
import { CLI_TOOL_REGISTRY } from '../../shared/cli-tools';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { onKeyActivate, stopPropagationOnKey } from '../utils/a11y';
import { LAUNCHER_SECTIONS, searchLauncher, type LauncherItem } from '../utils/launcher';
import { abbreviatePath } from '../utils/paths';
import '../styles/workflows.css';

interface LauncherProps {
  isOpen: boolean;
  items: readonly LauncherItem[];
  onClose: () => void;
  onResumeTranscript?: (hit: TranscriptSearchHit) => void;
  onPreviewTranscript?: (hit: TranscriptSearchHit) => void;
}

const HISTORY_FILTERS: ReadonlyArray<{ id: CliToolId | 'all'; label: string }> = [
  { id: 'all', label: 'All CLIs' },
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Antigravity' },
];

const optionId = (index: number) => `launcher-option-${index}`;

function formatCost(cost: number | undefined): string | null {
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost <= 0) return null;
  return cost < 0.01 ? '<$0.01' : `$${cost.toFixed(2)}`;
}

function formatAge(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * One box to get anywhere: switch to a session, start one in a recent folder,
 * search past conversations with `?`, or run a command.
 */
export function Launcher({
  isOpen,
  items,
  onClose,
  onResumeTranscript,
  onPreviewTranscript,
}: Readonly<LauncherProps>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef(true);
  const searchSeqRef = useRef(0);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [historyFilter, setHistoryFilter] = useState<CliToolId | 'all'>('all');
  const [historyHits, setHistoryHits] = useState<TranscriptSearchHit[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyElapsedMs, setHistoryElapsedMs] = useState<number | null>(null);
  const [historyTruncated, setHistoryTruncated] = useState(false);

  useFocusTrap(dialogRef, isOpen, restoreFocusRef);

  const historyMode = isOpen && Boolean(onResumeTranscript || onPreviewTranscript) && query.trimStart().startsWith('?');
  const historyQuery = historyMode ? query.trimStart().slice(1).trim() : '';

  const groups = useMemo(() => (isOpen && !historyMode ? searchLauncher(query, items) : []), [isOpen, historyMode, query, items]);
  const options = useMemo(() => groups.flatMap(group => group.items), [groups]);
  const resultCount = historyMode ? historyHits.length : options.length;
  const selected = Math.min(selectedIndex, Math.max(0, resultCount - 1));

  useEffect(() => {
    if (!isOpen) return;
    restoreFocusRef.current = true;
    setQuery('');
    setSelectedIndex(0);
    setHistoryFilter('all');
    setHistoryHits([]);
    setHistoryElapsedMs(null);
    setHistoryTruncated(false);
    inputRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!historyMode) return;
    const api = window.electronAPI?.transcripts?.search;
    if (!api) return;
    const seq = ++searchSeqRef.current;
    setHistoryLoading(true);
    const timer = setTimeout(() => {
      void api(historyQuery, historyFilter)
        .then(result => {
          if (searchSeqRef.current !== seq) return;
          setHistoryHits(result.hits);
          setHistoryElapsedMs(result.elapsedMs);
          setHistoryTruncated(result.truncated);
          setSelectedIndex(0);
          setHistoryLoading(false);
        })
        .catch(() => {
          if (searchSeqRef.current !== seq) return;
          setHistoryHits([]);
          setHistoryLoading(false);
        });
    }, 180);
    return () => clearTimeout(timer);
  }, [historyMode, historyQuery, historyFilter]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, options, historyHits]);

  if (!isOpen) return null;

  const search = (text: string) => { setQuery(text); setSelectedIndex(0); };

  const run = (item: LauncherItem, withOptions: boolean) => {
    if (item.narrowTo) {
      search(item.narrowTo);
      inputRef.current?.focus();
      return;
    }
    restoreFocusRef.current = item.section !== 'sessions';
    flushSync(onClose);
    (withOptions && item.runWithOptions ? item.runWithOptions : item.run)();
  };

  const runHistoryHit = (hit: TranscriptSearchHit, preview: boolean) => {
    restoreFocusRef.current = false;
    flushSync(onClose);
    if (preview && onPreviewTranscript) {
      onPreviewTranscript(hit);
    } else {
      onResumeTranscript?.(hit);
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      const step = key === 'ArrowDown' ? 1 : -1;
      if (resultCount > 0) setSelectedIndex((selected + step + resultCount) % resultCount);
    } else if (key === 'Enter') {
      event.preventDefault();
      if (historyMode) {
        const hit = historyHits[selected];
        if (hit) runHistoryHit(hit, event.shiftKey);
      } else if (options[selected]) {
        run(options[selected], event.shiftKey);
      }
    } else if (key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div className="dialog-overlay" onClick={onClose} onKeyDown={onKeyActivate(onClose)} role="button" tabIndex={-1}>
      <div
        ref={dialogRef}
        className="dialog launcher"
        role="dialog"
        aria-modal="true"
        aria-label="Go to a session, project or command"
        onClick={event => event.stopPropagation()}
        onKeyDown={stopPropagationOnKey}
        tabIndex={-1}
      >
        <div className="launcher-search">
          <input
            ref={inputRef}
            type="text"
            value={query}
            placeholder="Type a session, project, command — or ? to search history"
            role="combobox"
            aria-expanded="true"
            aria-label="Search"
            aria-controls="launcher-list"
            aria-activedescendant={resultCount > 0 ? optionId(selected) : undefined}
            autoComplete="off"
            spellCheck={false}
            onChange={event => search(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button type="button" className="launcher-close" onClick={onClose}>Esc</button>
        </div>

        {historyMode && (
          <div className="launcher-history-filters" role="group" aria-label="Filter history by CLI">
            {HISTORY_FILTERS.map(filter => (
              <button
                key={filter.id}
                type="button"
                className={`launcher-history-chip ${historyFilter === filter.id ? 'launcher-history-chip--active' : ''}`}
                onClick={() => {
                  setHistoryFilter(filter.id);
                  inputRef.current?.focus();
                }}
              >
                {filter.label}
              </button>
            ))}
          </div>
        )}

        <div ref={listRef} id="launcher-list" className="launcher-list" role="listbox" aria-label="Results">
          {!historyMode && groups.map(group => (
            <Fragment key={group.section}>
              <div className="launcher-heading" role="presentation">{LAUNCHER_SECTIONS[group.section]}</div>
              {group.items.map(item => {
                const index = options.indexOf(item);
                return (
                  <div
                    key={item.id}
                    id={optionId(index)}
                    className="launcher-option"
                    role="option"
                    tabIndex={-1}
                    aria-selected={index === selected}
                    title={item.runWithOptions ? 'Shift+Enter or Shift+click to change the settings first' : undefined}
                    onClick={event => run(item, event.shiftKey)}
                    onKeyDown={onKeyActivate(() => run(item, false))}
                    onMouseMove={() => { if (index !== selected) setSelectedIndex(index); }}
                  >
                    {item.dotClass && <span className={`status-dot status-dot--${item.dotClass}`} aria-hidden="true" />}
                    <span className="launcher-name">{item.name}</span>
                    <span className="launcher-detail">{item.detail}</span>
                    <span className="launcher-hint">{item.hint}</span>
                  </div>
                );
              })}
            </Fragment>
          ))}

          {historyMode && (
            <>
              <div className="launcher-heading" role="presentation">
                {historyQuery ? 'Matching conversations' : 'Recent local conversations'}
              </div>
              {historyLoading && <div className="launcher-empty" role="status">Searching transcripts…</div>}
              {!historyLoading && historyHits.map((hit, index) => {
                const toolName = CLI_TOOL_REGISTRY[hit.cliTool]?.displayName ?? hit.cliTool;
                const cost = formatCost(hit.totalCost);
                const age = formatAge(hit.updatedAt);
                return (
                  <div
                    key={`${hit.cliTool}:${hit.sessionId}`}
                    id={optionId(index)}
                    className="launcher-option"
                    role="option"
                    tabIndex={-1}
                    aria-selected={index === selected}
                    title="Enter to resume · Shift+Enter to preview read-only"
                    onClick={event => runHistoryHit(hit, event.shiftKey)}
                    onKeyDown={onKeyActivate(() => runHistoryHit(hit, false))}
                    onMouseMove={() => { if (index !== selected) setSelectedIndex(index); }}
                  >
                    <div className="launcher-history-row">
                      <div className="launcher-history-top">
                        <span className="launcher-name">{hit.title}</span>
                        <span className="launcher-hint">{toolName}{age ? ` · ${age}` : ''}</span>
                      </div>
                      {hit.snippet && <div className="launcher-history-snippet">{hit.snippet}</div>}
                      <div className="launcher-history-meta">
                        {hit.workingDir && <span>{abbreviatePath(hit.workingDir)}</span>}
                        {hit.model && <span>{hit.model}</span>}
                        {cost && <span>{cost}</span>}
                        {typeof hit.messageCount === 'number' && hit.messageCount > 0 && (
                          <span>{hit.messageCount} turns</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {!historyLoading && historyHits.length === 0 && (
                <div className="launcher-empty" role="status">No matching local conversations found.</div>
              )}
            </>
          )}

          {!historyMode && options.length === 0 && (
            <div className="launcher-empty" role="status">Nothing matches.</div>
          )}
        </div>

        {historyMode && (
          <div className="launcher-history-footer">
            <span>Enter: resume · Shift+Enter: preview</span>
            <span>
              {historyElapsedMs !== null ? `${historyHits.length} results · ${historyElapsedMs} ms` : ''}
              {historyTruncated ? ' (recent cap)' : ''}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
