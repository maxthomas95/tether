import { useState, useEffect, useRef, useId } from 'react';
import { EnvVarEditor } from '../EnvVarEditor';
import { HelpAnchor } from '../HelpAnchor';
import { VaultPickerDialog } from '../VaultPickerDialog';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { ENVIRONMENT_COLORS, type EnvironmentColor } from '../../../shared/environment-colors';
import type { EnvironmentType } from '../../../shared/types';
import { suggestVaultPath, VAULT_REF_PREFIX } from '../../utils/vault-path';
import { submitAndClose } from '../../utils/submit-and-close';

const isVaultRef = (v: string): boolean => v.startsWith(VAULT_REF_PREFIX);

interface NewEnvironmentDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (name: string, type: EnvironmentType, config: Record<string, unknown>, envVars: Record<string, string>, color?: EnvironmentColor) => Promise<boolean>;
  /** When set, the dialog opens in edit mode with pre-filled values. */
  editing?: { id: string; name: string; type: EnvironmentType; config: Record<string, unknown>; envVars: Record<string, string>; color?: EnvironmentColor } | null;
  onUpdate?: (id: string, name: string, type: EnvironmentType, config: Record<string, unknown>, envVars: Record<string, string>, color?: EnvironmentColor) => Promise<boolean>;
  /** Optional environment type to preselect on open (creation mode only). Used by welcome-pane CTAs. */
  initialType?: EnvironmentType;
}

export function NewEnvironmentDialog({ isOpen, onClose, onCreate, editing, onUpdate, initialType }: NewEnvironmentDialogProps) {
  const formId = useId();
  const [name, setName] = useState('');
  const [type, setType] = useState<EnvironmentType>('ssh');
  const [color, setColor] = useState<EnvironmentColor | undefined>(undefined);
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('');
  const [keyPath, setKeyPath] = useState('');
  const [password, setPassword] = useState('');
  const [storeInVault, setStoreInVault] = useState(false);
  const [vaultPath, setVaultPath] = useState('');
  const [authMethod, setAuthMethod] = useState<'agent' | 'key' | 'password'>('agent');
  const [defaultDir, setDefaultDir] = useState('~');
  const [useSudo, setUseSudo] = useState(false);
  const [remoteCliHooks, setRemoteCliHooks] = useState(false);
  const [globalHooksOn, setGlobalHooksOn] = useState(false);
  const [coderBinary, setCoderBinary] = useState('coder');
  const [coderAllowInsecureTls, setCoderAllowInsecureTls] = useState(false);
  const [envVars, setEnvVars] = useState<Record<string, string>>({});
  const [vaultConnected, setVaultConnected] = useState(false);
  const [vaultMount, setVaultMount] = useState('secret');
  const [vaultIdentity, setVaultIdentity] = useState<string | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [showVaultPicker, setShowVaultPicker] = useState(false);

  // Pre-fill form when editing
  useEffect(() => {
    if (!isOpen || !editing) return;
    setName(editing.name);
    setType(editing.type);
    setColor(editing.color);
    setEnvVars(editing.envVars || {});
    const cfg = editing.config || {};
    if (editing.type === 'ssh') {
      setHost((cfg.host as string) || '');
      setPort(String(cfg.port || 22));
      setUsername((cfg.username as string) || '');
      setDefaultDir((cfg.defaultDir as string) || '~');
      setUseSudo(!!(cfg.useSudo));
      setRemoteCliHooks(cfg.remoteCliHooks === true);
      if (cfg.useAgent) {
        setAuthMethod('agent');
      } else if (cfg.privateKeyPath) {
        setAuthMethod('key');
        setKeyPath(cfg.privateKeyPath as string);
      } else if (cfg.password) {
        setAuthMethod('password');
        // Don't pre-fill actual password for security — show placeholder
        setPassword('');
      } else {
        setAuthMethod('agent');
      }
    } else if (editing.type === 'coder') {
      setCoderBinary((cfg.binaryPath as string) || 'coder');
      setCoderAllowInsecureTls(cfg.allowInsecureTls === true);
    }
  }, [isOpen, editing]);

  useEffect(() => {
    if (!isOpen) return;
    window.electronAPI.vault.status().then(s => {
      setVaultConnected(s.enabled && s.loggedIn);
      setVaultIdentity(s.identity);
    }).catch(() => setVaultConnected(false));
    window.electronAPI.vault.getConfig().then(c => { if (c.mount) setVaultMount(c.mount); }).catch(() => {});
    // Remote hooks are only offered while the global CLI-hooks toggle is on.
    window.electronAPI.config.get?.('cliHooksEnabled')
      .then(v => setGlobalHooksOn(v === 'true'))
      .catch(() => setGlobalHooksOn(false));
  }, [isOpen]);

  // Preselect environment type when caller (e.g. welcome pane) requests it.
  // Honor only on open and only in creation mode — `editing` always wins.
  useEffect(() => {
    if (!isOpen || editing) return;
    if (initialType) setType(initialType);
  }, [isOpen, editing, initialType]);

  useEscapeKey(onClose, isOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, isOpen);

  if (!isOpen) return null;

  const passwordReady =
    authMethod !== 'password' || !!password;

  const suggestedVaultPath = suggestVaultPath(
    { mount: vaultMount },
    { identity: vaultIdentity },
    'ssh',
    name || host || 'host',
    'password',
  );

  const handleSubmit = async () => {
    if (creating || !name.trim() || (type === 'ssh' && !host.trim())) return;

    setCreating(true);
    setCreateError(null);

    const config: Record<string, unknown> = {};
    if (type === 'ssh') {
      config.host = host.trim();
      config.port = parseInt(port) || 22;
      config.username = username.trim() || 'root';
      config.defaultDir = defaultDir.trim() || '~';
      if (authMethod === 'agent') {
        config.useAgent = true;
      } else if (authMethod === 'key' && keyPath.trim()) {
        config.privateKeyPath = keyPath.trim();
      } else if (authMethod === 'password' && password) {
        if (isVaultRef(password)) {
          // Password field already holds a vault:// reference (picked via Browse).
          // Store verbatim — no upload, no encryption.
          config.password = password;
        } else if (storeInVault) {
          const ref = (vaultPath || suggestedVaultPath).trim();
          try {
            await window.electronAPI.vault.writeSecret(ref, password);
          } catch (err) {
            setCreateError(`Failed to write to Vault: ${err instanceof Error ? err.message : String(err)}`);
            setCreating(false);
            return;
          }
          config.password = ref;
        } else {
          config.password = password;
        }
      } else if (authMethod === 'password' && !password && editing) {
        // Editing mode: keep existing password if not changed
        config.password = editing.config.password;
      }
      if (useSudo) {
        config.useSudo = true;
      }
      if (remoteCliHooks && !useSudo) {
        config.remoteCliHooks = true;
      }
    } else if (type === 'coder') {
      config.binaryPath = coderBinary.trim() || 'coder';
      if (coderAllowInsecureTls) {
        config.allowInsecureTls = true;
      }
    }

    const created = await submitAndClose(
      () => editing && onUpdate
        ? onUpdate(editing.id, name.trim(), type, config, envVars, ...(color ? [color] : []))
        : onCreate(name.trim(), type, config, envVars, ...(color ? [color] : [])),
      () => {
        resetForm();
        onClose();
      },
    );
    if (!created) {
      setCreating(false);
    }
  };

  const resetForm = () => {
    setName(''); setColor(undefined); setHost(''); setPort('22'); setUsername('');
    setKeyPath(''); setPassword(''); setAuthMethod('agent'); setDefaultDir('~'); setEnvVars({});
    setStoreInVault(false); setVaultPath(''); setCreateError(null); setCreating(false); setUseSudo(false);
    setRemoteCliHooks(false);
    setCoderBinary('coder'); setCoderAllowInsecureTls(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    if (e.key === 'Enter' && name.trim() && (type !== 'ssh' || host.trim())) void handleSubmit();
  };

  return (
    <div className="dialog-overlay">
      <div ref={dialogRef} className="dialog" role="dialog" aria-modal="true" aria-label={editing ? 'Edit Environment' : 'New Environment'} onKeyDown={handleKeyDown}>
        <div className="dialog-header">
          <span>{editing ? 'Edit Environment' : 'New Environment'}</span>
          <HelpAnchor
            page="environments"
            anchor={type === 'ssh' ? 'ssh' : type === 'coder' ? 'coder' : 'local'}
            label={type === 'ssh' ? 'SSH environments' : type === 'coder' ? 'Coder environments' : 'Local environment'}
            className="dialog-header-help"
          />
          <button className="dialog-close" aria-label="Close dialog" onClick={onClose}>&times;</button>
        </div>
        <div className="dialog-body">
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-name`}>Name</label>
            <input id={`${formId}-name`}
              className="form-input"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="My VM"
              autoFocus
            />
          </div>

          <fieldset className="form-group environment-colors">
            <legend className="form-label">Color {!editing && '(picked for you if you choose none)'}</legend>
            {ENVIRONMENT_COLORS.map(option => (
              <label key={option} className={`environment-color-choice environment-color--${option}`} title={option === 'accent' ? 'Theme accent' : option}>
                <input type="radio" name={`${formId}-color`} value={option} checked={color === option} onChange={() => setColor(option)}
                  aria-label={option === 'accent' ? 'Theme accent' : option} />
              </label>
            ))}
          </fieldset>

          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-type`}>Type</label>
            <select id={`${formId}-type`}
              className="form-input"
              value={type}
              onChange={e => setType(e.target.value as EnvironmentType)}
              disabled={!!editing}
            >
              <option value="ssh">SSH</option>
              <option value="local">Local</option>
              <option value="coder">Coder</option>
            </select>
          </div>

          {type === 'ssh' && (
            <>
              <div className="form-group">
                <label className="form-label" htmlFor={`${formId}-host`}>Host</label>
                <div className="form-row">
                  <input id={`${formId}-host`}
                    className="form-input"
                    value={host}
                    onChange={e => setHost(e.target.value)}
                    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- example placeholder; reviewed safe in SonarQube Cloud
                    placeholder="192.168.1.100"
                  />
                  <input
                    className="form-input"
                    value={port}
                    aria-label="SSH port"
                    onChange={e => setPort(e.target.value)}
                    placeholder="22"
                    style={{ maxWidth: 70 }}
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor={`${formId}-username`}>Username</label>
                <input id={`${formId}-username`}
                  className="form-input"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  placeholder="root"
                />
              </div>

              <div className="form-group">
                <div className="form-label" id={`${formId}-authentication`}>Authentication</div>
                <div className="form-radio-group" role="radiogroup" aria-labelledby={`${formId}-authentication`}>
                  <label className="form-radio-label">
                    <input
                      type="radio"
                      name={`${formId}-auth-method`}
                      checked={authMethod === 'agent'}
                      onChange={() => setAuthMethod('agent')}
                    />
                    SSH Agent
                  </label>
                  <label className="form-radio-label">
                    <input
                      type="radio"
                      name={`${formId}-auth-method`}
                      checked={authMethod === 'key'}
                      onChange={() => setAuthMethod('key')}
                    />
                    Private Key File
                  </label>
                  <label className="form-radio-label">
                    <input
                      type="radio"
                      name={`${formId}-auth-method`}
                      checked={authMethod === 'password'}
                      onChange={() => setAuthMethod('password')}
                    />
                    Password
                  </label>
                </div>
                {authMethod === 'key' && (
                  <input
                    className="form-input"
                    value={keyPath}
                    aria-label="Private key path"
                    onChange={e => setKeyPath(e.target.value)}
                    placeholder="~/.ssh/id_ed25519"
                    style={{ marginTop: 6 }}
                  />
                )}
                {authMethod === 'password' && (
                  <div style={{ marginTop: 6 }}>
                    <div className="form-row">
                      <input
                        className="form-input"
                        type={isVaultRef(password) ? 'text' : 'password'}
                        value={password}
                        aria-label="SSH password"
                        onChange={e => setPassword(e.target.value)}
                        placeholder={editing ? 'Leave empty to keep current' : 'Enter password'}
                        spellCheck={false}
                      />
                      {vaultConnected && !isVaultRef(password) && (
                        <button
                          type="button"
                          className="form-btn"
                          onClick={() => setShowVaultPicker(true)}
                          title="Pick an existing secret from Vault"
                        >
                          Browse Vault
                        </button>
                      )}
                      {isVaultRef(password) && (
                        <button
                          type="button"
                          className="form-btn"
                          onClick={() => setPassword('')}
                          title="Clear the Vault reference"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {isVaultRef(password) && (
                      <p className="form-hint" style={{ marginTop: 4, color: 'var(--status-running)' }}>
                        Resolved from Vault at connect time.
                      </p>
                    )}
                    {vaultConnected && !isVaultRef(password) && (
                      <>
                        <label className="form-radio-label" style={{ marginTop: 6, marginBottom: 4 }}>
                          <input
                            type="checkbox"
                            checked={storeInVault}
                            onChange={e => setStoreInVault(e.target.checked)}
                          />
                          Store in Vault
                        </label>
                        {storeInVault && (
                          <>
                            <input
                              className="form-input"
                              value={vaultPath || suggestedVaultPath}
                              aria-label="Password Vault path"
                              onChange={e => setVaultPath(e.target.value)}
                              placeholder={suggestedVaultPath}
                              spellCheck={false}
                              style={{ marginTop: 4, fontSize: '0.85em' }}
                            />
                            <p className="form-hint" style={{ marginTop: 2 }}>
                              Password will be written to this Vault path on create.
                            </p>
                          </>
                        )}
                      </>
                    )}
                    {createError && (
                      <p className="form-hint" style={{ marginTop: 4, color: 'var(--status-dead)' }}>
                        {createError}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor={`${formId}-directory`}>Default Directory</label>
                <input id={`${formId}-directory`}
                  className="form-input"
                  value={defaultDir}
                  onChange={e => setDefaultDir(e.target.value)}
                  placeholder="~/repos"
                />
              </div>

              {authMethod === 'password' && (
                <div className="form-group">
                  <label className="form-radio-label">
                    <input
                      type="checkbox"
                      checked={useSudo}
                      onChange={e => setUseSudo(e.target.checked)}
                    />
                    Run as root (sudo -i)
                  </label>
                  <span className="form-hint">
                    Elevate to root via sudo before launching. Uses the SSH password.
                  </span>
                </div>
              )}

              <div className="form-group">
                <label className="form-radio-label">
                  {/* `checked` must mirror what handleSubmit persists (consent
                      survives the global toggle being off; sudo clears it) —
                      otherwise the dialog shows one state and saves another. */}
                  <input
                    type="checkbox"
                    checked={remoteCliHooks && !useSudo}
                    disabled={!globalHooksOn || useSudo}
                    onChange={e => setRemoteCliHooks(e.target.checked)}
                  />
                  Install CLI status hooks on this host
                </label>
                <span className="form-hint">
                  {!globalHooksOn
                    ? 'Requires the global "CLI status hooks" toggle in Settings → Sessions.'
                    : useSudo
                      ? 'Not available for sudo-elevated environments — the CLI runs as root, whose config files Tether does not touch.'
                      : 'Tether will keep a small helper under ~/.tether and add hook entries to ~/.claude/settings.json and ~/.codex/config.toml on this host while sessions run. Entries are removed when the last session ends. Requires Node.js on the host.'}
                </span>
              </div>
            </>
          )}

          {type === 'coder' && (
            <>
              <div className="form-group">
                <label className="form-label" htmlFor={`${formId}-coder-path`}>Coder CLI Path</label>
                <input id={`${formId}-coder-path`}
                  className="form-input"
                  value={coderBinary}
                  onChange={e => setCoderBinary(e.target.value)}
                  placeholder="coder"
                />
                <span className="form-hint">
                  Path to the `coder` binary. Leave as `coder` if it's on your PATH.
                  Tether uses `coder ssh &lt;workspace&gt;` to connect, so you must be
                  logged in via `coder login` before creating sessions.
                </span>
              </div>
              <div className="form-group">
                <label className="form-radio-label">
                  <input
                    type="checkbox"
                    checked={coderAllowInsecureTls}
                    onChange={e => setCoderAllowInsecureTls(e.target.checked)}
                  />
                  Allow insecure TLS for Coder API lookup
                </label>
                <span className="form-hint">
                  Only use this for self-signed internal Coder deployments. Session SSH still uses the Coder CLI.
                </span>
              </div>
            </>
          )}

          <details className="form-group">
            <summary className="form-label" style={{ cursor: 'pointer' }}>
              Environment Variables (optional)
            </summary>
            <div style={{ marginTop: 8 }}>
              <EnvVarEditor vars={envVars} onChange={setEnvVars} compact vaultEnabled={vaultConnected} />
            </div>
          </details>
        </div>
        <div className="dialog-footer">
          <button className="form-btn" onClick={onClose}>Cancel</button>
          <button
            className="form-btn form-btn--primary"
            onClick={handleSubmit}
            disabled={creating || !name.trim() || (type === 'ssh' && (!host.trim() || (!editing && !passwordReady)))}
          >
            {creating
              ? (editing ? 'Saving\u2026' : 'Creating\u2026')
              : (editing ? 'Save Changes' : 'Create Environment')}
          </button>
        </div>
      </div>

      <VaultPickerDialog
        isOpen={showVaultPicker}
        onClose={() => setShowVaultPicker(false)}
        onSelect={ref => {
          setPassword(ref);
          setStoreInVault(false);
          setShowVaultPicker(false);
        }}
      />
    </div>
  );
}
