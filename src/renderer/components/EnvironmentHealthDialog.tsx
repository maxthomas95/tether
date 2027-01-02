import { useCallback, useEffect, useRef, useState } from 'react';
import type { EnvironmentHealthCliCheck, EnvironmentHealthReport } from '../../shared/env-health';
import type { CoderWorkspace, EnvironmentInfo } from '../../shared/types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import '../styles/env-health.css';

interface EnvironmentHealthDialogProps {
  environment: EnvironmentInfo;
  onClose: () => void;
}

function statusSourceLabel(cap: EnvironmentHealthCliCheck['statusCapability']): string {
  if (cap === 'reported') return 'Reported by CLI';
  if (cap === 'hooks') return 'CLI hooks';
  return 'Terminal activity';
}

function formatSqliteLabel(available: boolean | undefined): string {
  if (available === undefined) return 'n/a';
  return available ? 'Available' : 'Unavailable (< Node 22.5)';
}

function RuntimeStats({ report }: Readonly<{ report: EnvironmentHealthReport }>) {
  const hostText = report.platform ? `${report.platform}/${report.arch ?? ''}` : 'Unknown';
  const sqliteText = formatSqliteLabel(report.sqliteAvailable);

  return (
    <div className="env-health-grid">
      {report.platform && (
        <div className="env-health-stat">
          <div className="env-health-stat__label">Platform</div>
          <div className="env-health-stat__value">{hostText}</div>
        </div>
      )}
      {report.user && (
        <div className="env-health-stat">
          <div className="env-health-stat__label">User</div>
          <div className="env-health-stat__value">{report.user}</div>
        </div>
      )}
      {report.nodeVersion !== undefined && (
        <div className="env-health-stat">
          <div className="env-health-stat__label">Node.js</div>
          <div className="env-health-stat__value">{report.nodeVersion ?? 'Not found'}</div>
        </div>
      )}
      {report.sqliteAvailable !== undefined && (
        <div className="env-health-stat">
          <div className="env-health-stat__label">node:sqlite</div>
          <div className="env-health-stat__value">{sqliteText}</div>
        </div>
      )}
      {report.gitVersion !== undefined && (
        <div className="env-health-stat">
          <div className="env-health-stat__label">Git</div>
          <div className="env-health-stat__value">{report.gitVersion ?? 'Not found'}</div>
        </div>
      )}
      {report.coderVersion !== undefined && (
        <div className="env-health-stat">
          <div className="env-health-stat__label">Coder CLI</div>
          <div className="env-health-stat__value">{report.coderVersion ?? 'Not found'}</div>
        </div>
      )}
    </div>
  );
}

function CliChecksTable({ clis }: Readonly<{ clis: readonly EnvironmentHealthCliCheck[] }>) {
  if (clis.length === 0) return null;
  return (
    <table className="env-health-table">
      <thead>
        <tr>
          <th>CLI</th>
          <th>Status</th>
          <th>Version</th>
          <th>Status source</th>
        </tr>
      </thead>
      <tbody>
        {clis.map(cli => (
          <tr key={cli.id}>
            <td title={cli.path ?? cli.binary}>{cli.displayName}</td>
            <td>
              <span className={`env-health-pill ${cli.found ? 'env-health-pill--ok' : 'env-health-pill--missing'}`}>
                {cli.found ? 'Found' : 'Not found'}
              </span>
            </td>
            <td>{cli.version ?? (cli.found ? 'Detected' : '—')}</td>
            <td>{statusSourceLabel(cli.statusCapability)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function EnvironmentHealthDialog({ environment, onClose }: Readonly<EnvironmentHealthDialogProps>) {
  const [report, setReport] = useState<EnvironmentHealthReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<CoderWorkspace[]>([]);
  const [selectedWorkspace, setSelectedWorkspace] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);

  useEscapeKey(onClose, true);
  useFocusTrap(dialogRef, true);

  const runCheck = useCallback(async (workspace?: string) => {
    setChecking(true);
    setError(null);
    try {
      const next = await window.electronAPI.environment.checkHealth(environment.id, workspace || undefined);
      setReport(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Health check failed.');
    } finally {
      setChecking(false);
    }
  }, [environment.id]);

  useEffect(() => {
    void runCheck();
    if (environment.type === 'coder') {
      window.electronAPI.coder.listWorkspaces(environment.id)
        .then(list => setWorkspaces(list.filter(ws => ws.status === 'running')))
        .catch(() => setWorkspaces([]));
    }
  }, [environment.id, environment.type, runCheck]);

  let bannerClass = 'env-health-banner';
  if (report) {
    bannerClass = report.reachable ? 'env-health-banner env-health-banner--ok' : 'env-health-banner env-health-banner--error';
  }

  return (
    <div className="dialog-overlay">
      <div
        ref={dialogRef}
        className="dialog env-health-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Test environment: ${environment.name}`}
      >
        <div className="dialog-header">
          <span>Environment health — {environment.name}</span>
          <button type="button" className="dialog-close" aria-label="Close dialog" onClick={onClose}>&times;</button>
        </div>

        <div className="dialog-body">
          {environment.type === 'coder' && (
            <div className="env-health-workspace-bar">
              <select
                className="form-input"
                aria-label="Running Coder workspace"
                value={selectedWorkspace}
                onChange={e => setSelectedWorkspace(e.target.value)}
                disabled={checking}
              >
                <option value="">Coder CLI only (do not connect to a workspace)</option>
                {workspaces.map(ws => (
                  <option key={ws.name} value={ws.name}>{ws.name} (running)</option>
                ))}
              </select>
              <button
                type="button"
                className="form-btn"
                onClick={() => { void runCheck(selectedWorkspace); }}
                disabled={checking}
              >
                {checking ? 'Testing…' : 'Check target'}
              </button>
            </div>
          )}

          {checking && !report && (
            <output className="form-hint">Checking environment…</output>
          )}

          {error && (
            <div className="env-health-banner env-health-banner--error">
              <span className="env-health-banner__title">{error}</span>
            </div>
          )}

          {report && (
            <>
              <div className={bannerClass}>
                <div>
                  <div className="env-health-banner__title">
                    {report.reachable ? 'Reachable' : 'Unavailable'}
                    {report.workspace ? ` · ${report.workspace}` : ''}
                  </div>
                  {report.error && <div className="env-health-banner__meta">{report.error}</div>}
                </div>
                <span className="env-health-banner__meta">{report.latencyMs} ms</span>
              </div>

              <RuntimeStats report={report} />
              <CliChecksTable clis={report.clis} />

              {report.notes.length > 0 && (
                <ul className="env-health-notes">
                  {report.notes.map(note => <li key={note}>{note}</li>)}
                </ul>
              )}
            </>
          )}
        </div>

        <div className="dialog-footer">
          <button
            type="button"
            className="form-btn"
            onClick={() => { void runCheck(selectedWorkspace); }}
            disabled={checking}
          >
            {checking ? 'Testing…' : 'Re-test'}
          </button>
          <button type="button" className="form-btn form-btn--primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
