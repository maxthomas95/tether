import { useState, useEffect, useCallback, useMemo, useRef, useId } from 'react';
import { ResumeChatDialog } from './ResumeChatDialog';
import { EnvVarEditor } from '../EnvVarEditor';
import { HelpAnchor } from '../HelpAnchor';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { projectKey, type ProjectLaunch } from '../../../shared/project-launches';
import type { RecentProject } from '../../utils/recent-projects';
import { joinCoderDirectory, splitCoderDirectory } from '../../utils/remote-path';
import { RemoteFolderPicker } from './RemoteFolderPicker';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import type { EnvironmentInfo, LaunchProfileInfo, GitProviderInfo, GitRepoInfo, CloneProgressInfo, AdoProjectInfo, CoderWorkspace, CoderTemplate, CoderTemplateParam, CliToolId, CreateSessionOptions } from '../../../shared/types';
import { CLI_TOOL_REGISTRY } from '../../../shared/cli-tools';
import type { CliToolDef } from '../../../shared/cli-tools';
import { onKeyActivate } from '../../utils/a11y';
import { shouldHandleDialogEnter } from '../../utils/dialog-keyboard';
import { submitAndClose } from '../../utils/submit-and-close';
import { MAX_ALWAYS_ON_NAME_LENGTH, messageName, supportsMessaging, type CreateAlwaysOnOptions } from '../../../shared/always-on';
import { suggestAlwaysOnName } from '../../utils/always-on';
import { buildLaunchRequest } from '../../utils/create-session-request';
import { formatBehaviorSummary, formatOverridesSummary } from './NewSessionSummaryBadges';
import '../../styles/new-session-compact.css';

type CliFlagsPerTool = Partial<Record<CliToolId, string[]>>;

type SourceTab = 'local' | 'newfolder' | 'clone' | 'gitea' | 'ado' | 'github';

function isCliToolId(value: string | null): value is CliToolId {
  return !!value && Object.prototype.hasOwnProperty.call(CLI_TOOL_REGISTRY, value);
}

interface CoderCreateInlineProps {
  templates: CoderTemplate[];
  loadingTemplates: boolean;
  selectedTemplate: string;
  setSelectedTemplate: (v: string) => void;
  workspaceName: string;
  setWorkspaceName: (v: string) => void;
  params: CoderTemplateParam[];
  loadingParams: boolean;
  paramValues: Record<string, string>;
  setParamValue: (name: string, value: string) => void;
  creating: boolean;
  progress: string;
  error: string;
  onCancel: () => void;
  onCreate: () => void;
}

function CoderCreateInline({
  templates, loadingTemplates, selectedTemplate, setSelectedTemplate,
  workspaceName, setWorkspaceName,
  params, loadingParams, paramValues, setParamValue,
  creating, progress, error, onCancel, onCreate,
}: CoderCreateInlineProps) {
  const formId = useId();
  const nameValid = workspaceName === '' || /^[a-z][a-z0-9-]*$/.test(workspaceName);
  return (
    <div className="form-group" style={{ borderLeft: '2px solid var(--accent)', paddingLeft: 12, marginTop: 8 }}>
      <label className="form-label" htmlFor={`${formId}-template`}>Template</label>
      <select id={`${formId}-template`}
        className="form-input"
        value={selectedTemplate}
        onChange={e => setSelectedTemplate(e.target.value)}
        disabled={loadingTemplates || creating}
      >
        <option value="">
          {loadingTemplates ? 'Loading templates...' : 'Select a template'}
        </option>
        {templates.map(t => (
          <option key={t.name} value={t.name}>
            {t.displayName}{t.description ? ` \u2014 ${t.description}` : ''}
          </option>
        ))}
      </select>

      <label className="form-label" htmlFor={`${formId}-name`} style={{ marginTop: 8 }}>Workspace Name</label>
      <input id={`${formId}-name`}
        className="form-input"
        value={workspaceName}
        onChange={e => setWorkspaceName(e.target.value)}
        placeholder="my-workspace"
        disabled={creating}
      />
      {!nameValid && (
        <span className="form-hint" style={{ color: 'var(--status-dead)' }}>
          Lowercase letters, numbers, and hyphens only. Must start with a letter.
        </span>
      )}

      {loadingParams && (
        <span className="form-hint">Loading template parameters...</span>
      )}

      {!loadingParams && params.length > 0 && params.map(p => (
        <div key={p.name} style={{ marginTop: 8 }}>
          <label className="form-label" htmlFor={`${formId}-param-${encodeURIComponent(p.name)}`}>
            {p.displayName}
            {!p.required && <span style={{ opacity: 0.5, fontWeight: 'normal' }}> (optional)</span>}
          </label>
          {p.description && (
            <span className="form-hint" style={{ marginBottom: 4, display: 'block' }}>{p.description}</span>
          )}
          {p.options.length > 0 ? (
            <select id={`${formId}-param-${encodeURIComponent(p.name)}`}
              className="form-input"
              value={paramValues[p.name] ?? p.defaultValue}
              onChange={e => setParamValue(p.name, e.target.value)}
              disabled={creating}
            >
              {!p.required && !p.options.some(o => o.value === '') && (
                <option value="">None</option>
              )}
              {p.options.map(o => (
                <option key={o.value} value={o.value}>{o.name}</option>
              ))}
            </select>
          ) : (
            <input id={`${formId}-param-${encodeURIComponent(p.name)}`}
              className="form-input"
              value={paramValues[p.name] ?? p.defaultValue}
              onChange={e => setParamValue(p.name, e.target.value)}
              placeholder={p.defaultValue || ''}
              disabled={creating}
            />
          )}
        </div>
      ))}

      {creating && progress && (
        <span className="form-hint" style={{ color: 'var(--status-running)', marginTop: 8, display: 'block' }}>{progress}</span>
      )}

      {error && (
        <span className="form-hint" style={{ color: 'var(--status-dead)', marginTop: 8, display: 'block' }}>{error}</span>
      )}

      <div className="form-row" style={{ marginTop: 8 }}>
        <button className="form-btn" onClick={onCancel} disabled={creating}>Cancel</button>
        <button
          className="form-btn form-btn--primary"
          onClick={onCreate}
          disabled={!selectedTemplate || !workspaceName.trim() || !nameValid || creating || loadingParams}
        >
          {creating ? 'Creating...' : 'Create Workspace'}
        </button>
      </div>
    </div>
  );
}

interface CoderCloneTargetProps {
  envId: string;
  workspaces: CoderWorkspace[];
  loadingCoder: boolean;
  coderError: string;
  refresh: () => void;
  workspace: string;
  setWorkspace: (v: string) => void;
  clonePath: string;
  setClonePath: (v: string) => void;
  fullPath: string;
  disabled: boolean;
  showCreate: boolean;
  onToggleCreate: () => void;
  createProps: Omit<CoderCreateInlineProps, 'onCancel'>;
}

function CoderCloneTarget({
  envId,
  workspaces,
  loadingCoder,
  coderError,
  refresh,
  workspace,
  setWorkspace,
  clonePath,
  setClonePath,
  fullPath,
  disabled,
  showCreate,
  onToggleCreate,
  createProps,
}: CoderCloneTargetProps) {
  const formId = useId();
  return (
    <>
      <div className="form-group">
        <label className="form-label" htmlFor={`${formId}-workspace`}>Coder workspace</label>
        <div className="form-row">
          <select id={`${formId}-workspace`}
            className="form-input"
            value={workspace}
            onChange={e => setWorkspace(e.target.value)}
            disabled={disabled || loadingCoder || workspaces.length === 0}
          >
            <option value="">
              {loadingCoder
                ? 'Loading workspaces...'
                : workspaces.length === 0
                  ? 'No workspaces found'
                  : 'Select a workspace'}
            </option>
            {workspaces.map(ws => (
              <option key={`${ws.owner}/${ws.name}`} value={ws.name}>
                {ws.owner}/{ws.name} ({ws.status})
              </option>
            ))}
          </select>
          <button className="form-btn" onClick={refresh} disabled={disabled || loadingCoder || !envId}>
            Refresh
          </button>
          <button className="form-btn" onClick={onToggleCreate} disabled={disabled || loadingCoder} title="Create new workspace from template">
            + New
          </button>
        </div>
        {coderError && (
          <span className="form-hint" style={{ color: 'var(--status-dead)' }}>{coderError}</span>
        )}
      </div>

      {showCreate && (
        <CoderCreateInline {...createProps} onCancel={onToggleCreate} />
      )}

      <div className="form-group">
        <label className="form-label" htmlFor={`${formId}-clone-path`}>Clone into (path inside workspace)</label>
        <input id={`${formId}-clone-path`}
          className="form-input"
          value={clonePath}
          onChange={e => setClonePath(e.target.value)}
          placeholder="~"
          disabled={disabled}
        />
        {fullPath && (
          <span className="form-hint">Will clone to <code>{fullPath}</code> inside the workspace.</span>
        )}
      </div>
    </>
  );
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Each folder once, in the order given. */
function uniqueFolders(folders: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const folder of folders) {
    const key = projectKey(null, folder);
    if (!byKey.has(key)) byKey.set(key, folder);
  }
  return [...byKey.values()];
}

interface NewSessionDialogProps {
  isOpen: boolean;
  environments: EnvironmentInfo[];
  profiles: LaunchProfileInfo[];
  onClose: () => void;
  onCreate: (request: CreateSessionOptions) => Promise<boolean>;
  onCreateAlwaysOn: (options: CreateAlwaysOnOptions) => Promise<boolean>;
  /** Names already in use, so the suggested one is free. */
  alwaysOnNames?: readonly string[];
  /** Optional environment to preselect when the dialog opens. Used by the welcome pane CTAs. */
  initialEnvId?: string;
  initialDirectory?: string;
  /** How folders were last started, most recent first. */
  launches?: readonly ProjectLaunch[];
  /** Folders used before, most recent first. */
  recentFolders?: readonly RecentProject[];
  /** Start a folder again with the settings used there last time. */
  onStartAgain?: (launch: ProjectLaunch, label: string) => void;
  /** Name of the sidebar group the session will join, as long as the preselected environment is kept. */
  groupName?: string;
}

export function NewSessionDialog({ isOpen, environments, profiles, onClose, onCreate, onCreateAlwaysOn, alwaysOnNames, initialEnvId, initialDirectory, groupName, launches = [], recentFolders = [], onStartAgain }: NewSessionDialogProps) {
  const formId = useId();
  const [envId, setEnvId] = useState<string>('');
  const initializedOpen = useRef(false);
  const [resumeOpen, setResumeOpen] = useState(false);
  const [enableResumePicker, setEnableResumePicker] = useState(true);
  const [directory, setDirectory] = useState('');
  const [label, setLabel] = useState('');
  const [alwaysOn, setAlwaysOn] = useState(false);
  const [reachable, setReachable] = useState(false);
  const [keepRunning, setKeepRunning] = useState(false);
  /** Null until edited, so the suggestion follows the folder and environment. */
  const [alwaysOnNameInput, setAlwaysOnNameInput] = useState<string | null>(null);
  const [reposRoot, setReposRoot] = useState<string | null>(null);
  const [repoDirs, setRepoDirs] = useState<string[]>([]);
  const [showRepoConfig, setShowRepoConfig] = useState(false);
  const [reposRootInput, setReposRootInput] = useState('');
  const [sessionEnvVars, setSessionEnvVars] = useState<Record<string, string>>({});
  const [appDefaultEnvVars, setAppDefaultEnvVars] = useState<Record<string, string>>({});
  const [defaultCliFlagsPerTool, setDefaultCliFlagsPerTool] = useState<CliFlagsPerTool>({});
  const [disabledFlags, setDisabledFlags] = useState<Set<string>>(new Set());
  const [sessionCliFlags, setSessionCliFlags] = useState<string[]>([]);
  const [customFlag, setCustomFlag] = useState('');
  const [profileId, setProfileId] = useState<string | null>(null);
  const [cliTool, setCliTool] = useState<CliToolId>('claude');
  const [customBinary, setCustomBinary] = useState('');
  const [vaultEnabled, setVaultEnabled] = useState(false);

  // Worktree state (local tab only)
  const [dirIsRepo, setDirIsRepo] = useState(false);
  const [createWorktree, setCreateWorktree] = useState(false);
  const [worktreeBranch, setWorktreeBranch] = useState('');
  const [worktreePath, setWorktreePath] = useState('');
  const [worktreePathEdited, setWorktreePathEdited] = useState(false);
  const [creatingWorktree, setCreatingWorktree] = useState(false);
  const [creatingSession, setCreatingSession] = useState(false);
  const [worktreeError, setWorktreeError] = useState('');

  // Tab state
  const [activeTab, setActiveTab] = useState<SourceTab>('local');
  const [gitProviders, setGitProviders] = useState<GitProviderInfo[]>([]);

  // New folder state
  const [newFolderName, setNewFolderName] = useState('');
  const [initGitOnNewFolder, setInitGitOnNewFolder] = useState(true);
  const [creatingNewFolder, setCreatingNewFolder] = useState(false);
  const [newFolderError, setNewFolderError] = useState('');

  // Create-on-remote state (within New folder mode)
  const [createOnRemote, setCreateOnRemote] = useState(false);
  const [remoteProviderId, setRemoteProviderId] = useState('');
  const [remoteIsPrivate, setRemoteIsPrivate] = useState(true);
  const [remoteDescription, setRemoteDescription] = useState('');
  const [adoProjects, setAdoProjects] = useState<AdoProjectInfo[]>([]);
  const [loadingAdoProjects, setLoadingAdoProjects] = useState(false);
  const [selectedAdoProjectId, setSelectedAdoProjectId] = useState('');
  const [adoProjectsError, setAdoProjectsError] = useState('');

  // Clone state
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneDestination, setCloneDestination] = useState('');
  const [cloning, setCloning] = useState(false);
  const [cloneProgress, setCloneProgress] = useState<CloneProgressInfo | null>(null);
  const [cloneError, setCloneError] = useState('');

  // Coder-specific clone target: workspace to clone into + path template (supports `~`)
  const [coderCloneWorkspace, setCoderCloneWorkspace] = useState('');
  const [coderClonePath, setCoderClonePath] = useState('~');

  // Provider browse state
  const [providerSearchQuery, setProviderSearchQuery] = useState('');
  const [providerRepos, setProviderRepos] = useState<GitRepoInfo[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<GitRepoInfo | null>(null);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [repoError, setRepoError] = useState('');
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Coder workspace state
  const [coderWorkspaces, setCoderWorkspaces] = useState<CoderWorkspace[]>([]);
  const [loadingCoder, setLoadingCoder] = useState(false);
  const [coderError, setCoderError] = useState('');

  // Coder workspace creation state
  const [showCreateWorkspace, setShowCreateWorkspace] = useState(false);
  const [coderTemplates, setCoderTemplates] = useState<CoderTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [templateParams, setTemplateParams] = useState<CoderTemplateParam[]>([]);
  const [loadingParams, setLoadingParams] = useState(false);
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [createWorkspaceError, setCreateWorkspaceError] = useState('');
  const [createProgress, setCreateProgress] = useState('');

  // Load repos root, app default env vars, CLI flags, and git providers
  useEffect(() => {
    if (!isOpen) return;
    window.electronAPI.config.get('enableResumePicker').then(value => setEnableResumePicker(value !== 'false')).catch(() => {});
    window.electronAPI.config.getDefaultEnvVars?.()?.then(setAppDefaultEnvVars).catch(() => {});
    window.electronAPI.config.getDefaultCliFlagsPerTool?.()?.then(v => setDefaultCliFlagsPerTool(v || {})).catch(() => {});
    window.electronAPI.config.get('reposRoot').then(async val => {
      setReposRoot(val);
      if (val) {
        setReposRootInput(val);
        setCloneDestination(val);
        setRepoDirs(await window.electronAPI.scanReposDir(val).catch(() => []));
      }
    }).catch(() => {});
    window.electronAPI.gitProvider.list().then(setGitProviders).catch(() => {});
    window.electronAPI.vault.status().then(s => setVaultEnabled(s.loggedIn)).catch(() => {});
    window.electronAPI.config.get?.('defaultCliTool')?.then(value => {
      if (isCliToolId(value)) setCliTool(value);
    }).catch(() => {});
    window.electronAPI.config.get?.('defaultCustomCliBinary')?.then(value => {
      if (typeof value === 'string') setCustomBinary(value.trim());
    }).catch(() => {});
  }, [isOpen]);

  // Auto-fill default directory when environment changes
  useEffect(() => {
    if (!envId) return;
    const env = environments.find(e => e.id === envId);
    if (env?.config?.defaultDir && !directory) {
      setDirectory(env.config.defaultDir as string);
    }
  }, [envId, environments, directory]);

  // Initialize once per opening so the user can change a suggested environment.
  useEffect(() => {
    if (!isOpen) { initializedOpen.current = false; return; }
    if (initializedOpen.current || environments.length === 0) return;
    initializedOpen.current = true;
    const env = environments.find(e => e.id === initialEnvId) ?? environments[0];
    setEnvId(env.id);
    setDirectory(initialDirectory ?? (typeof env.config?.defaultDir === 'string' ? env.config.defaultDir : ''));
    setActiveTab('local');
  }, [isOpen, environments, initialEnvId, initialDirectory]);

  // Pre-select default profile when dialog opens
  useEffect(() => {
    if (isOpen && profiles.length > 0) {
      const defaultProfile = profiles.find(p => p.isDefault);
      setProfileId(defaultProfile ? defaultProfile.id : null);
    }
  }, [isOpen, profiles]);

  const selectedEnv = environments.find(e => e.id === envId);
  const isSSH = selectedEnv?.type === 'ssh';
  const isCoder = selectedEnv?.type === 'coder';
  const coderDirectory = splitCoderDirectory(isCoder ? directory : '');
  const launchesHere = [...launches, ...recentFolders].filter(({ environmentId }) =>
    environmentId ? environmentId === envId : selectedEnv?.type === 'local');
  const foldersHere = uniqueFolders(launchesHere.map(({ workingDir }) => workingDir));
  const lastLaunch = launches.find(launch => (launch.environmentId ? launch.environmentId === envId : selectedEnv?.type === 'local')
    && projectKey(envId, launch.workingDir) === projectKey(envId, directory));

  // New folder mode is local-only; revert to Local tab if env switches to SSH/Coder
  useEffect(() => {
    if (activeTab === 'newfolder' && (isSSH || isCoder)) {
      setActiveTab('local');
    }
  }, [activeTab, isSSH, isCoder]);

  // Auto-pick first provider when "Create on remote" turns on
  useEffect(() => {
    if (createOnRemote && !remoteProviderId && gitProviders.length > 0) {
      setRemoteProviderId(gitProviders[0].id);
    }
  }, [createOnRemote, remoteProviderId, gitProviders]);

  // Load ADO projects when an ADO provider is the remote target
  useEffect(() => {
    if (!createOnRemote || !remoteProviderId) {
      setAdoProjects([]);
      setSelectedAdoProjectId('');
      setAdoProjectsError('');
      return;
    }
    const provider = gitProviders.find(p => p.id === remoteProviderId);
    if (provider?.type !== 'ado') {
      setAdoProjects([]);
      setSelectedAdoProjectId('');
      setAdoProjectsError('');
      return;
    }
    setLoadingAdoProjects(true);
    setAdoProjectsError('');
    globalThis.electronAPI.gitProvider.listProjects(remoteProviderId)
      .then(projects => {
        setAdoProjects(projects);
        const defaultProj = provider.defaultProject;
        if (defaultProj) {
          const match = projects.find(p => p.name === defaultProj);
          if (match) setSelectedAdoProjectId(match.id);
        }
      })
      .catch(err => setAdoProjectsError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoadingAdoProjects(false));
  }, [createOnRemote, remoteProviderId, gitProviders]);

  // Detect whether the chosen local directory is a git repo
  useEffect(() => {
    const trimmed = directory.trim();
    setDirIsRepo(false);
    setCreateWorktree(false);
    setWorktreePathEdited(false);
    setWorktreePath('');
    if (activeTab !== 'local' || isSSH || isCoder || !trimmed) return;
    let current = true;
    window.electronAPI.git.isRepo(trimmed)
      .then(result => { if (current) setDirIsRepo(result); })
      .catch(() => { if (current) setDirIsRepo(false); });
    return () => { current = false; };
  }, [directory, activeTab, isSSH, isCoder]);

  // Auto-fill worktree path from branch name when user hasn't manually edited it
  useEffect(() => {
    if (!createWorktree || !worktreeBranch || worktreePathEdited) return;
    const sep = directory.includes('/') ? '/' : '\\';
    let end = directory.length;
    while (end > 0 && (directory[end - 1] === '/' || directory[end - 1] === '\\')) end--;
    const base = directory.slice(0, end);
    const lastSep = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
    const repoName = lastSep >= 0 ? base.slice(lastSep + 1) : base;
    const parent = lastSep > 0 ? base.slice(0, lastSep) : base;
    const safeBranch = worktreeBranch.replace(/\//g, '-');
    setWorktreePath(`${parent}${sep}${repoName}-${safeBranch}`);
  }, [createWorktree, worktreeBranch, worktreePathEdited, directory]);

  // Set default provider when tab changes to a provider tab.
  // If the current selection belongs to a different provider type (e.g. switching
  // from Gitea to GitHub), reset to the first matching provider and clear stale results.
  useEffect(() => {
    if (activeTab !== 'gitea' && activeTab !== 'ado' && activeTab !== 'github') return;
    const matching = gitProviders.filter(p => p.type === activeTab);
    if (matching.length === 0) return;
    if (matching.some(p => p.id === selectedProviderId)) return;
    setSelectedProviderId(matching[0].id);
    setProviderRepos([]);
    setSelectedRepo(null);
    setProviderSearchQuery('');
  }, [activeTab, gitProviders, selectedProviderId]);

  // Debounced repo search for provider tabs
  useEffect(() => {
    if (activeTab !== 'gitea' && activeTab !== 'ado' && activeTab !== 'github') return;
    if (!selectedProviderId) return;

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setLoadingRepos(true);
      setRepoError('');
      window.electronAPI.gitProvider.listRepos(selectedProviderId, providerSearchQuery || undefined)
        .then(repos => {
          setProviderRepos(repos);
          setLoadingRepos(false);
        })
        .catch((err: unknown) => {
          setProviderRepos([]);
          setRepoError(err instanceof Error ? err.message : String(err));
          setLoadingRepos(false);
        });
    }, 300);

    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [activeTab, selectedProviderId, providerSearchQuery]);

  // Clone progress listener
  useEffect(() => {
    if (!isOpen) return;
    const unsub = window.electronAPI.git.onCloneProgress((info) => {
      setCloneProgress(info);
    });
    return unsub;
  }, [isOpen]);

  const saveReposRoot = useCallback(async () => {
    const val = reposRootInput.trim();
    if (val) {
      await window.electronAPI.config.set('reposRoot', val);
      setReposRoot(val);
      setCloneDestination(val);
      const dirs = await window.electronAPI.scanReposDir(val);
      setRepoDirs(dirs);
    }
    setShowRepoConfig(false);
  }, [reposRootInput]);

  const selectedProfile = profiles.find(p => p.id === profileId);

  // Effective default flags for the selected CLI tool
  const effectiveDefaultFlags = useMemo(
    () => defaultCliFlagsPerTool[cliTool] || [],
    [defaultCliFlagsPerTool, cliTool],
  );
  const selectedProfileFlags = useMemo(
    () => selectedProfile?.cliFlagsPerTool?.[cliTool] || (cliTool === 'claude' ? selectedProfile?.cliFlags : []) || [],
    [selectedProfile, cliTool],
  );

  // Reset disabled flags when CLI tool changes (different tool = different defaults)
  useEffect(() => { setDisabledFlags(new Set()); }, [cliTool, profileId]);

  const fetchCoderWorkspaces = useCallback((id: string) => {
    setLoadingCoder(true);
    setCoderError('');
    window.electronAPI.coder.listWorkspaces(id)
      .then(ws => {
        setCoderWorkspaces(ws);
        setLoadingCoder(false);
      })
      .catch((err: unknown) => {
        setCoderWorkspaces([]);
        setCoderError(err instanceof Error ? err.message : String(err));
        setLoadingCoder(false);
      });
  }, []);

  const fetchCoderTemplates = useCallback((id: string) => {
    setLoadingTemplates(true);
    window.electronAPI.coder.listTemplates(id)
      .then(setCoderTemplates)
      .catch(() => setCoderTemplates([]))
      .finally(() => setLoadingTemplates(false));
  }, []);

  // Fetch template parameters when user picks a template
  const handleSelectTemplate = useCallback((templateName: string) => {
    setSelectedTemplate(templateName);
    setTemplateParams([]);
    setParamValues({});
    if (!templateName || !envId) return;
    const tmpl = coderTemplates.find(t => t.name === templateName);
    if (!tmpl?.activeVersionId) return;
    setLoadingParams(true);
    window.electronAPI.coder.getTemplateParams(envId, tmpl.activeVersionId)
      .then(params => {
        setTemplateParams(params);
        // Pre-fill defaults
        const defaults: Record<string, string> = {};
        for (const p of params) {
          defaults[p.name] = p.defaultValue;
        }
        setParamValues(defaults);
      })
      .catch(() => setTemplateParams([]))
      .finally(() => setLoadingParams(false));
  }, [envId, coderTemplates]);

  const setParamValue = useCallback((name: string, value: string) => {
    setParamValues(prev => ({ ...prev, [name]: value }));
  }, []);

  const handleCreateWorkspace = useCallback(async () => {
    if (!envId || !selectedTemplate || !newWorkspaceName.trim()) return;
    setCreatingWorkspace(true);
    setCreateWorkspaceError('');
    setCreateProgress('Starting...');
    const unsub = window.electronAPI.coder.onCreateProgress((line) => {
      setCreateProgress(line);
    });
    try {
      const ws = await window.electronAPI.coder.createWorkspace({
        environmentId: envId,
        templateName: selectedTemplate,
        workspaceName: newWorkspaceName.trim(),
        parameters: paramValues,
      });
      setCoderWorkspaces(prev => [...prev, ws]);
      setDirectory(ws.name);
      setCoderCloneWorkspace(ws.name);
      setShowCreateWorkspace(false);
      setSelectedTemplate('');
      setNewWorkspaceName('');
      setTemplateParams([]);
      setParamValues({});
    } catch (err: unknown) {
      setCreateWorkspaceError(err instanceof Error ? err.message : String(err));
    } finally {
      unsub();
      setCreatingWorkspace(false);
      setCreateProgress('');
    }
  }, [envId, selectedTemplate, newWorkspaceName, paramValues]);

  const toggleCreateWorkspace = useCallback(() => {
    setShowCreateWorkspace(prev => {
      if (!prev && coderTemplates.length === 0 && envId) {
        fetchCoderTemplates(envId);
      }
      return !prev;
    });
    setCreateWorkspaceError('');
  }, [coderTemplates.length, envId, fetchCoderTemplates]);

  // Load Coder workspaces when a Coder env is selected
  useEffect(() => {
    if (!isOpen || !isCoder || !envId) {
      setCoderWorkspaces([]);
      setCoderError('');
      return;
    }
    fetchCoderWorkspaces(envId);
  }, [isOpen, isCoder, envId, fetchCoderWorkspaces]);

  const inheritedVars = useMemo(() => ({
    ...appDefaultEnvVars,
    ...(selectedEnv?.envVars || {}),
    ...(selectedProfile?.envVars || {}),
  }), [appDefaultEnvVars, selectedEnv, selectedProfile]);

  // Derived repo name from clone URL
  const derivedRepoName = useMemo(() => {
    if (!cloneUrl) return '';
    const last = cloneUrl.split('/').pop() || '';
    return last.replace(/\.git$/, '');
  }, [cloneUrl]);

  const cloneFullPath = useMemo(() => {
    if (!cloneDestination || !derivedRepoName) return '';
    const sep = cloneDestination.includes('/') ? '/' : '\\';
    return `${cloneDestination}${sep}${derivedRepoName}`;
  }, [cloneDestination, derivedRepoName]);

  const newFolderFullPath = useMemo(() => {
    const trimmed = newFolderName.trim();
    if (!reposRoot || !trimmed) return '';
    const sep = reposRoot.includes('/') ? '/' : '\\';
    return `${reposRoot}${sep}${trimmed}`;
  }, [reposRoot, newFolderName]);

  const selectedRemoteProvider = gitProviders.find(p => p.id === remoteProviderId);

  // For Coder: joined "<parentPath>/<repoName>" inside the workspace.
  const coderCloneFullPath = useMemo(() => {
    const repoName = activeTab === 'clone'
      ? derivedRepoName
      : (selectedRepo?.fullName.split('/').pop() || '');
    if (!repoName) return '';
    const parent = coderClonePath.trim() || '~';
    const trimmed = parent.endsWith('/') ? parent.slice(0, -1) : parent;
    return `${trimmed}/${repoName}`;
  }, [activeTab, derivedRepoName, selectedRepo, coderClonePath]);

  useEscapeKey(() => resetAndClose(), isOpen && !resumeOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, isOpen && !resumeOpen);

  if (!isOpen) return null;

  const handleBrowse = async () => {
    if (isSSH) return;
    const dir = await window.electronAPI.dialog.openDirectory();
    if (dir) setDirectory(dir);
  };

  const defaultAlwaysOnName = suggestAlwaysOnName({ environment: selectedEnv, directory, reposRoot, taken: alwaysOnNames });
  const canMessage = supportsMessaging(cliTool);
  const alwaysOnName = alwaysOnNameInput?.trim() || defaultAlwaysOnName;

  const offersKeepRunning = activeTab === 'local' && cliTool === 'claude' && !alwaysOn;
  const hasVariables = [sessionEnvVars, selectedEnv?.envVars, profiles.find(p => p.id === profileId)?.envVars]
    .some(vars => Object.keys(vars ?? {}).length > 0);

  /** An always-on session usually looks after every repo, so it starts from the folder that holds them. */
  const toggleAlwaysOn = (checked: boolean) => {
    setAlwaysOn(checked);
    if (checked) setCreateWorktree(false);
    if (!reposRoot || isSSH || isCoder) return;
    const environmentDefault = typeof selectedEnv?.config?.defaultDir === 'string' ? selectedEnv.config.defaultDir : '';
    // A folder the user picked is kept.
    if (checked && (!directory.trim() || directory === environmentDefault)) setDirectory(reposRoot);
    else if (!checked && directory === reposRoot) setDirectory(environmentDefault);
  };

  const changeEnvironment = (id: string) => {
    setEnvId(id);
    const isLocal = environments.find(env => env.id === id)?.type === 'local';
    setDirectory(alwaysOn && isLocal && reposRoot ? reposRoot : '');
  };

  /** The launch settings chosen in this dialog, for a session in `workingDir`. */
  const launchRequest = (workingDir: string, sessionLabel: string, extra: Partial<CreateSessionOptions> = {}): CreateSessionOptions =>
    buildLaunchRequest({
      workingDir, label: sessionLabel, environmentId: envId, env: sessionEnvVars, cliArgs: sessionCliFlags,
      disabledFlags, profileId, cliTool, customBinary,
    }, extra);

  /** Returns the new worktree's directory, or null (with the error shown) when it could not be created. */
  const addRequestedWorktree = async (sourceRepo: string): Promise<string | null> => {
    const branch = worktreeBranch.trim();
    const path = worktreePath.trim();
    if (!branch || !path) {
      setWorktreeError('Branch name and path are required.');
      return null;
    }
    setCreatingWorktree(true);
    setWorktreeError('');
    try {
      return await window.electronAPI.git.worktreeAdd({ sourceRepo, worktreePath: path, branch });
    } catch (err: unknown) {
      setWorktreeError(errorText(err));
      setCreatingWorktree(false);
      return null;
    }
  };

  /** A worktree made for a session that then failed to start is not left behind silently. */
  const removeUnusedWorktree = async (sourceRepo: string) => {
    try {
      await window.electronAPI.git.worktreeRemove({ sourceRepo, worktreePath: worktreePath.trim(), force: true });
    } catch (err: unknown) {
      setWorktreeError(`The session did not start and the worktree was left at ${worktreePath.trim()}: ${errorText(err)}`);
    }
  };

  const handleCreate = async (resumeToolSessionId?: string) => {
    const sourceDir = directory.trim();
    if (!sourceDir || creatingWorktree || creatingSession) return;

    if (alwaysOn) {
      setCreatingSession(true);
      try {
        const launch = launchRequest(sourceDir, alwaysOnName);
        await submitAndClose(() => onCreateAlwaysOn({ name: alwaysOnName, reachable, launch }), resetAndClose);
      } finally {
        setCreatingSession(false);
      }
      return;
    }

    const worktreeSourceRepo = createWorktree && dirIsRepo ? sourceDir : undefined;
    let effectiveDir = sourceDir;
    if (worktreeSourceRepo) {
      const worktreeDir = await addRequestedWorktree(worktreeSourceRepo);
      if (worktreeDir === null) return;
      effectiveDir = worktreeDir;
    } else {
      setCreatingSession(true);
    }

    try {
      const defaultLabel = worktreeSourceRepo?.split(/[\\/]/).findLast(Boolean) ?? '';
      const created = await submitAndClose(
        () => onCreate(launchRequest(effectiveDir, label.trim() || defaultLabel, {
          resumeToolSessionId, worktreeOf: worktreeSourceRepo, keepRunning: (offersKeepRunning && keepRunning && !hasVariables) || undefined,
        })),
        resetAndClose,
      );
      if (!created && worktreeSourceRepo) await removeUnusedWorktree(worktreeSourceRepo);
    } finally {
      setCreatingWorktree(false);
      setCreatingSession(false);
    }
  };

  type NewFolderValidation =
    | { ok: false; err?: string }
    | { ok: true; name: string; adoProject?: { id: string; name: string } };

  const validateNewFolderForm = (): NewFolderValidation => {
    const name = newFolderName.trim();
    if (!name || !reposRoot) return { ok: false };
    if (/[\\/]/.test(name)) return { ok: false, err: 'Folder name cannot contain path separators.' };
    if (!createOnRemote) return { ok: true, name };
    if (!selectedRemoteProvider) return { ok: false, err: 'Pick a remote provider.' };
    if (selectedRemoteProvider.type === 'ado') {
      const proj = adoProjects.find(p => p.id === selectedAdoProjectId);
      if (!proj) return { ok: false, err: 'Pick an ADO project.' };
      return { ok: true, name, adoProject: { id: proj.id, name: proj.name } };
    }
    return { ok: true, name };
  };

  const createRemoteRepoIfRequested = async (
    name: string,
    adoProject: { id: string; name: string } | undefined,
  ): Promise<string | null> => {
    if (!createOnRemote || !selectedRemoteProvider) return null;
    const created = await globalThis.electronAPI.gitProvider.createRepo(selectedRemoteProvider.id, {
      name,
      description: remoteDescription.trim() || undefined,
      isPrivate: remoteIsPrivate,
      adoProject,
    });
    return created.cloneUrl;
  };

  const handleCreateNewFolder = async () => {
    const validation = validateNewFolderForm();
    if (!validation.ok) {
      if (validation.err) setNewFolderError(validation.err);
      return;
    }
    const { name, adoProject } = validation;

    setCreatingNewFolder(true);
    setNewFolderError('');

    try {
      // Step 1: Create remote first. If this fails, no local mess.
      const remoteUrl = await createRemoteRepoIfRequested(name, adoProject);

      // Step 2: Create local folder + git init. Force git init when wiring a remote.
      const willInitGit = createOnRemote || initGitOnNewFolder;
      let createdPath: string;
      try {
        createdPath = await globalThis.electronAPI.git.createFolder(newFolderFullPath, willInitGit);
      } catch (localErr) {
        // Rare: local fails after remote succeeded. Surface both so the user can recover.
        const localMsg = localErr instanceof Error ? localErr.message : String(localErr);
        const message = remoteUrl
          ? `Remote was created but local folder failed: ${localMsg}. Clone manually with: git clone ${remoteUrl}`
          : localMsg;
        setNewFolderError(message);
        setCreatingNewFolder(false);
        return;
      }

      // Step 3: Wire remote (if created). Non-fatal — open the session even if this fails.
      if (remoteUrl) {
        try {
          await globalThis.electronAPI.git.remoteAdd(createdPath, 'origin', remoteUrl);
        } catch (remoteAddErr) {
          const msg = remoteAddErr instanceof Error ? remoteAddErr.message : String(remoteAddErr);
          setNewFolderError(`Folder + remote created but 'git remote add' failed: ${msg}. Run: git -C "${createdPath}" remote add origin ${remoteUrl}`);
        }
      }

      await submitAndClose(
        () => onCreate(launchRequest(createdPath, label.trim() || name)),
        resetAndClose,
      );
    } catch (err: unknown) {
      setNewFolderError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingNewFolder(false);
    }
  };

  const handleClone = async () => {
    const url = activeTab === 'clone' ? cloneUrl.trim() : selectedRepo?.cloneUrl;
    if (!url) return;

    const repoName = activeTab === 'clone'
      ? derivedRepoName
      : (selectedRepo?.fullName.split('/').pop() || '');
    if (!repoName) return;

    setCloning(true);
    setCloneError('');
    setCloneProgress(null);

    try {
      if (isCoder) {
        if (!coderCloneWorkspace || !envId) {
          setCloneError('Pick a Coder workspace to clone into.');
          setCloning(false);
          return;
        }
        const destInside = coderCloneFullPath;
        // Encode workspace + target subdir so CoderTransport runs
        // `git clone <url> <subdir> && cd <subdir> && <cli>` inside the
        // workspace PTY. All clone output streams to the terminal.
        await submitAndClose(
          () => onCreate(launchRequest(`${coderCloneWorkspace}::${destInside}`, label.trim() || repoName, { cloneUrl: url })),
          resetAndClose,
        );
        return;
      }

      if (!cloneDestination.trim()) {
        setCloneError('Destination directory is required.');
        setCloning(false);
        return;
      }
      const sep = cloneDestination.includes('/') ? '/' : '\\';
      const fullDest = `${cloneDestination.trim()}${sep}${repoName}`;
      const clonedPath = await window.electronAPI.git.clone(url, fullDest);
      await submitAndClose(
        () => onCreate(launchRequest(clonedPath, label.trim() || repoName)),
        resetAndClose,
      );
    } catch (err: unknown) {
      setCloneError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloning(false);
    }
  };

  const resetAndClose = () => {
    setResumeOpen(false);
    setDirectory('');
    setLabel('');
    setAlwaysOn(false);
    setReachable(false);
    setKeepRunning(false);
    setAlwaysOnNameInput(null);
    setEnvId('');
    setDirIsRepo(false);
    setCreateWorktree(false);
    setWorktreeBranch('');
    setWorktreePath('');
    setWorktreePathEdited(false);
    setCreatingWorktree(false);
    setCreatingSession(false);
    setWorktreeError('');
    setSessionEnvVars({});
    setSessionCliFlags([]);
    setCustomFlag('');
    setActiveTab('local');
    setNewFolderName('');
    setInitGitOnNewFolder(true);
    setCreatingNewFolder(false);
    setNewFolderError('');
    setCreateOnRemote(false);
    setRemoteProviderId('');
    setRemoteIsPrivate(true);
    setRemoteDescription('');
    setAdoProjects([]);
    setLoadingAdoProjects(false);
    setSelectedAdoProjectId('');
    setAdoProjectsError('');
    setCloneUrl('');
    setCloneDestination(reposRoot || '');
    setCloning(false);
    setCloneProgress(null);
    setCloneError('');
    setProviderSearchQuery('');
    setProviderRepos([]);
    setSelectedRepo(null);
    setSelectedProviderId('');
    setRepoError('');
    setProfileId(null);
    setCoderCloneWorkspace('');
    setCoderClonePath('~');
    setShowCreateWorkspace(false);
    setCoderTemplates([]);
    setSelectedTemplate('');
    setNewWorkspaceName('');
    setTemplateParams([]);
    setLoadingParams(false);
    setParamValues({});
    setCreatingWorkspace(false);
    setCreateWorkspaceError('');
    setCreateProgress('');
    setCliTool('claude');
    setCustomBinary('');
    onClose();
  };

  const canCreateLocalSession = Boolean(directory.trim()) && !creatingWorktree && !creatingSession;
  const canCreateNewFolderSession = Boolean(newFolderName.trim())
    && Boolean(reposRoot)
    && !creatingNewFolder
    && (!createOnRemote || (Boolean(remoteProviderId) && (selectedRemoteProvider?.type !== 'ado' || Boolean(selectedAdoProjectId))));

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.repeat || !shouldHandleDialogEnter(e.target)) return;

    if (activeTab === 'local' && canCreateLocalSession) {
      e.preventDefault();
      e.stopPropagation();
      void handleCreate();
      return;
    }

    if (activeTab === 'newfolder' && canCreateNewFolderSession) {
      e.preventDefault();
      e.stopPropagation();
      void handleCreateNewFolder();
    }
    // Esc handled by useEscapeKey at document level (works regardless of focus)
  };

  const dirName = (fullPath: string) => fullPath.split(/[\\/]/).pop() || fullPath;

  const hasGitea = gitProviders.some(p => p.type === 'gitea');
  const hasAdo = gitProviders.some(p => p.type === 'ado');
  const hasGithub = gitProviders.some(p => p.type === 'github');
  const isProviderTab = activeTab === 'gitea' || activeTab === 'ado' || activeTab === 'github';
  const dialogClass = `dialog ${isProviderTab ? 'dialog--wide' : ''}`;

  const matchingProviders = gitProviders.filter(p => p.type === activeTab);
  const behaviorSummary = formatBehaviorSummary({
    alwaysOn,
    keepRunning: keepRunning && offersKeepRunning && !hasVariables,
    createWorktree: createWorktree && !alwaysOn && !isSSH && !isCoder && dirIsRepo,
  });
  const activeFlagCount = effectiveDefaultFlags.filter(f => !disabledFlags.has(f)).length
    + selectedProfileFlags.filter(f => !disabledFlags.has(f)).length
    + sessionCliFlags.length;
  const envCount = Object.keys(inheritedVars).length + Object.keys(sessionEnvVars).length;
  const overridesSummary = formatOverridesSummary({
    profileName: selectedProfile?.name ?? null,
    activeFlagCount,
    envCount,
  });

  const profilePicker = profiles.length > 0 ? (
    <div className="form-group">
      <div className="form-label" id={`${formId}-profile`}>Profile</div>
      <fieldset className="repo-picker" aria-labelledby={`${formId}-profile`} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <button
          className={`repo-picker-item ${profileId === null ? 'repo-picker-item--selected' : ''}`}
          aria-pressed={profileId === null}
          onClick={() => setProfileId(null)}
        >
          None
        </button>
        {profiles.map(p => (
          <button
            key={p.id}
            className={`repo-picker-item ${profileId === p.id ? 'repo-picker-item--selected' : ''}`}
            aria-pressed={profileId === p.id}
            onClick={() => setProfileId(p.id)}
          >
            {p.name}
          </button>
        ))}
      </fieldset>
    </div>
  ) : null;

  return (
    <>
    <div className="dialog-overlay" inert={resumeOpen} aria-hidden={resumeOpen || undefined}>
      <div ref={dialogRef} className={dialogClass} role="dialog" aria-modal="true" aria-label="New session" onKeyDown={handleKeyDown}>
        <div className="dialog-header">
          <span>{groupName && !alwaysOn && envId === initialEnvId ? `New session in ${groupName}` : 'New session'}</span>
          <HelpAnchor page="sessions" anchor="creating-sessions" label="Creating sessions" className="dialog-header-help" />
          <button className="dialog-close" aria-label="Close dialog" onClick={resetAndClose}>&times;</button>
        </div>
        <div className="dialog-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
          {/* Source tabs */}
          <div className="source-tabs">
            <button
              className={`source-tab ${activeTab === 'local' ? 'source-tab--active' : ''}`}
              onClick={() => setActiveTab('local')}
            >{isCoder ? 'Workspace' : 'Existing directory'}</button>
            {!isSSH && !isCoder && (
              <button
                className={`source-tab ${activeTab === 'newfolder' ? 'source-tab--active' : ''}`}
                onClick={() => setActiveTab('newfolder')}
              >New folder</button>
            )}
            <button
              className={`source-tab ${activeTab === 'clone' ? 'source-tab--active' : ''}`}
              onClick={() => setActiveTab('clone')}
            >Clone URL</button>
            {hasGitea && (
              <button
                className={`source-tab ${activeTab === 'gitea' ? 'source-tab--active' : ''}`}
                onClick={() => setActiveTab('gitea')}
              >Gitea</button>
            )}
            {hasAdo && (
              <button
                className={`source-tab ${activeTab === 'ado' ? 'source-tab--active' : ''}`}
                onClick={() => setActiveTab('ado')}
              >ADO</button>
            )}
            {hasGithub && (
              <button
                className={`source-tab ${activeTab === 'github' ? 'source-tab--active' : ''}`}
                onClick={() => setActiveTab('github')}
              >GitHub</button>
            )}
          </div>

          {/* Environment + CLI tool (side-by-side when multiple environments exist) */}
          <div className={environments.length > 1 ? 'ns-grid-2 form-group' : undefined}>
            {environments.length > 1 && (
              <div className="form-group">
                <label className="form-label" htmlFor="new-session-environment">Environment</label>
                <select id="new-session-environment"
                  className="form-input"
                  value={envId}
                  onChange={e => changeEnvironment(e.target.value)}
                >
                  {environments.map(env => (
                    <option key={env.id} value={env.id}>
                      {env.name} ({env.type})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="form-group">
              <label className="form-label" htmlFor="new-session-cli">CLI tool</label>
              <select id="new-session-cli"
                className="form-input"
                value={cliTool}
                onChange={e => setCliTool(e.target.value as CliToolId)}
              >
                {Object.values(CLI_TOOL_REGISTRY).map((tool: CliToolDef) => (
                  <option key={tool.id} value={tool.id}>{tool.displayName}</option>
                ))}
              </select>
            </div>
          </div>

          {cliTool === 'custom' && (
            <div className="form-group">
              <label className="form-label" htmlFor={`${formId}-binary`}>Binary Name</label>
              <input id={`${formId}-binary`}
                className="form-input"
                value={customBinary}
                onChange={e => setCustomBinary(e.target.value)}
                placeholder="my-cli"
              />
              <span className="form-hint">
                Name or path of the CLI binary to run.
              </span>
            </div>
          )}

          {activeTab !== 'local' && profilePicker && (
            <details className="ns-disclosure" open={Boolean(selectedProfile) || undefined}>
              <summary className="ns-disclosure__summary">
                <span className="ns-disclosure__title">
                  <span className="ns-disclosure__chev" aria-hidden="true">▸</span>
                  Launch profile
                </span>
                <span className={`ns-disclosure__badge ${selectedProfile ? 'ns-disclosure__badge--lit' : ''}`}>
                  {selectedProfile?.name ?? 'None'}
                </span>
              </summary>
              <div className="ns-disclosure__body">{profilePicker}</div>
            </details>
          )}

          {/* === LOCAL TAB === */}
          {activeTab === 'local' && (
            <>
              {!isSSH && !isCoder && !alwaysOn && reposRoot && repoDirs.length > 0 && (
                <div className="form-group">
                  <div className="form-label" id={`${formId}-quick-pick`}>Quick Pick</div>
                  <fieldset className="repo-picker" aria-labelledby={`${formId}-quick-pick`} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
                    {repoDirs.map(dir => (
                      <button
                        key={dir}
                        className={`repo-picker-item ${directory === dir ? 'repo-picker-item--selected' : ''}`}
                        aria-pressed={directory === dir}
                        onClick={() => setDirectory(dir)}
                      >
                        {dirName(dir)}
                      </button>
                    ))}
                  </fieldset>
                </div>
              )}

              {isCoder ? (
                <>
                  <div className="form-group">
                    <label className="form-label" htmlFor={`${formId}-workspace`}>Workspace</label>
                    <div className="form-row">
                      <select id={`${formId}-workspace`}
                        className="form-input"
                        value={coderDirectory.workspace}
                        onChange={e => setDirectory(e.target.value)}
                        disabled={loadingCoder || coderWorkspaces.length === 0}
                      >
                        <option value="">
                          {loadingCoder
                            ? 'Loading workspaces...'
                            : coderWorkspaces.length === 0
                              ? 'No workspaces found'
                              : 'Select a workspace'}
                        </option>
                        {coderWorkspaces.map(ws => (
                          <option key={`${ws.owner}/${ws.name}`} value={ws.name}>
                            {ws.owner}/{ws.name} ({ws.status})
                          </option>
                        ))}
                      </select>
                      <button
                        className="form-btn"
                        onClick={() => envId && fetchCoderWorkspaces(envId)}
                        disabled={loadingCoder}
                      >
                        Refresh
                      </button>
                      <button
                        className="form-btn"
                        onClick={toggleCreateWorkspace}
                        disabled={loadingCoder}
                        title="Create new workspace from template"
                      >
                        + New
                      </button>
                    </div>
                    {coderError && (
                      <span className="form-hint" style={{ color: 'var(--status-dead)' }}>
                        {coderError}
                      </span>
                    )}
                    {!coderError && !showCreateWorkspace && (
                      <span className="form-hint">
                        Workspace must be running. Start it from the Coder UI if stopped.
                      </span>
                    )}
                  </div>
                  {coderDirectory.workspace && !showCreateWorkspace && (
                    <div className="form-group">
                      <label className="form-label" htmlFor={`${formId}-coder-folder`}>Folder (optional)</label>
                      <input id={`${formId}-coder-folder`}
                        className="form-input"
                        value={coderDirectory.folder}
                        onChange={e => setDirectory(joinCoderDirectory(coderDirectory.workspace, e.target.value))}
                        placeholder="Home folder of the workspace"
                      />
                      <RemoteFolderPicker
                        environmentId={envId} workspace={coderDirectory.workspace} autoConnect={false}
                        value={coderDirectory.folder} onChange={folder => setDirectory(joinCoderDirectory(coderDirectory.workspace, folder))}
                        recent={foldersHere.map(splitCoderDirectory).filter(row => row.workspace === coderDirectory.workspace && row.folder).map(row => row.folder)}
                      />
                    </div>
                  )}
                  {showCreateWorkspace && (
                    <CoderCreateInline
                      templates={coderTemplates}
                      loadingTemplates={loadingTemplates}
                      selectedTemplate={selectedTemplate}
                      setSelectedTemplate={handleSelectTemplate}
                      workspaceName={newWorkspaceName}
                      setWorkspaceName={setNewWorkspaceName}
                      params={templateParams}
                      loadingParams={loadingParams}
                      paramValues={paramValues}
                      setParamValue={setParamValue}
                      creating={creatingWorkspace}
                      progress={createProgress}
                      error={createWorkspaceError}
                      onCancel={toggleCreateWorkspace}
                      onCreate={handleCreateWorkspace}
                    />
                  )}
                </>
              ) : (
                <div className="form-group">
                  <label className="form-label" htmlFor="new-session-directory">
                    {isSSH ? 'Remote directory' : 'Directory'}
                  </label>
                  <div className="form-row">
                    <input id="new-session-directory"
                      className="form-input"
                      value={directory}
                      onChange={e => setDirectory(e.target.value)}
                      placeholder={isSSH ? '~/repos/my-project' : 'C:\\repos\\my-project'}
                      autoFocus={!reposRoot}
                    />
                    {!isSSH && (
                      <button className="form-btn" onClick={handleBrowse}>Browse</button>
                    )}
                  </div>
                  {isSSH && !!selectedEnv?.config?.host && (
                    <span className="form-hint">
                      on {String(selectedEnv.config.username || 'root')}@{String(selectedEnv.config.host)}
                    </span>
                  )}
                  {isSSH && (
                    <RemoteFolderPicker
                      environmentId={envId} value={directory} onChange={setDirectory} recent={foldersHere}
                      runsAsRoot={selectedEnv?.config?.useSudo === true}
                      // A machine that was never used may ask to trust its key first, so wait for a click there.
                      autoConnect={foldersHere.length > 0}
                    />
                  )}
                </div>
              )}

              {lastLaunch && onStartAgain && !alwaysOn && !createWorktree && (
                <div className="start-again">
                  <span>{lastLaunch.customCliBinary ?? CLI_TOOL_REGISTRY[lastLaunch.cliTool].displayName}, same settings as last time</span>
                  <button type="button" className="form-btn" disabled={creatingSession} onClick={() => { onStartAgain(lastLaunch, label.trim()); resetAndClose(); }}>Start</button>
                </div>
              )}

              {!alwaysOn && (
                <div className="form-group">
                  <label className="form-label" htmlFor="new-session-label">Label (optional)</label>
                  <input id="new-session-label"
                    className="form-input"
                    value={label}
                    onChange={e => setLabel(e.target.value)}
                    placeholder={createWorktree ? "Source repository name" : "Auto-generated from directory name"}
                  />
                </div>
              )}

              {/* Behavior disclosure: Worktree, Always on, Keep running */}
              <details className="ns-disclosure" open={behaviorSummary.active || undefined}>
                <summary className="ns-disclosure__summary">
                  <span className="ns-disclosure__title">
                    <span className="ns-disclosure__chev" aria-hidden="true">▸</span>
                    Behavior
                  </span>
                  <span className={`ns-disclosure__badge ${behaviorSummary.active ? 'ns-disclosure__badge--lit' : ''}`}>
                    {behaviorSummary.text}
                  </span>
                </summary>
                <div className="ns-disclosure__body">
                  {!isSSH && !isCoder && !alwaysOn && dirIsRepo && (
                    <div className="form-group">
                      <label className="form-radio-label" style={{ cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={createWorktree}
                          onChange={e => setCreateWorktree(e.target.checked)}
                        />
                        <span>Create as new git worktree</span>
                      </label>
                      <span className="form-hint">
                        Recommended when running multiple sessions on the same repo — each gets its own branch checkout.
                      </span>
                      {createWorktree && (
                        <div style={{ marginTop: 8, paddingLeft: 12, borderLeft: '2px solid var(--accent)' }}>
                          <label className="form-label" htmlFor={`${formId}-branch`}>New branch name</label>
                          <input id={`${formId}-branch`}
                            className="form-input"
                            value={worktreeBranch}
                            onChange={e => setWorktreeBranch(e.target.value)}
                            placeholder="feat/my-change"
                            disabled={creatingWorktree}
                            autoFocus
                          />
                          <label className="form-label" htmlFor={`${formId}-worktree-path`} style={{ marginTop: 8 }}>Worktree path</label>
                          <input id={`${formId}-worktree-path`}
                            className="form-input"
                            value={worktreePath}
                            onChange={e => { setWorktreePath(e.target.value); setWorktreePathEdited(true); }}
                            placeholder="C:\repo\myrepo-feat-my-change"
                            disabled={creatingWorktree}
                          />
                          {worktreeError && (
                            <span className="form-hint" style={{ color: 'var(--status-dead)', marginTop: 4, display: 'block' }}>
                              {worktreeError}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="form-group">
                    <div className="always-on-toggle">
                      <label className="form-radio-label">
                        <input type="checkbox" checked={alwaysOn} onChange={e => toggleAlwaysOn(e.target.checked)} />
                        <span>Always on</span>
                      </label>
                      <HelpAnchor page="sessions" anchor="always-on-sessions" label="Always-on sessions" />
                    </div>
                    <span className="form-hint">Keeps this session running in the background whenever Tether is open.</span>
                    {alwaysOn && (
                      <div className="always-on-options">
                        <div className="always-on-explainer">
                          <strong>How it works</strong>
                          <ul>
                            <li>Starts by itself when you open Tether, and restarts if it crashes.</li>
                            <li>{canMessage && reachable
                              ? 'Waits for work. It does nothing until you type in it or another session messages it.'
                              : 'Waits for work. It does nothing until you open it and type.'}</li>
                            <li>Stops when you quit Tether. Next time, it starts a new conversation.</li>
                          </ul>
                          {canMessage && <span>Good for a helper that is always there, such as one that runs builds on this machine for your other sessions.</span>}
                        </div>
                        <div>
                          <label className="form-label" htmlFor={`${formId}-always-on-name`}>Name</label>
                          <input id={`${formId}-always-on-name`}
                            className="form-input"
                            value={alwaysOnNameInput ?? defaultAlwaysOnName}
                            maxLength={MAX_ALWAYS_ON_NAME_LENGTH}
                            onChange={e => setAlwaysOnNameInput(e.target.value)}
                            placeholder={defaultAlwaysOnName}
                          />
                        </div>
                        {canMessage ? (
                          <div>
                            <label className="form-radio-label">
                              <input type="checkbox" checked={reachable} onChange={e => setReachable(e.target.checked)} />
                              <span>Let other Claude Code sessions message this one</span>
                            </label>
                            <span className="form-hint">
                              {messageName(alwaysOnName) && <>They reach it as <code>{messageName(alwaysOnName)}</code>. </>}
                              Turns on Remote Control, so sessions on your other machines can reach it through your Claude account.
                              {reachable && ' To use it, choose Copy handoff instructions from its menu in the sidebar and paste them into the session that should send it work.'}
                            </span>
                          </div>
                        ) : (
                          <span className="form-hint">Other sessions can only message Claude Code. You give this one work by opening it.</span>
                        )}
                      </div>
                    )}
                    {offersKeepRunning && (
                      <>
                        <div className="always-on-toggle">
                          <label className="form-radio-label">
                            <input type="checkbox" checked={keepRunning && !hasVariables} disabled={hasVariables} onChange={e => setKeepRunning(e.target.checked)} />
                            <span>Keep running after Tether closes</span>
                          </label>
                          <HelpAnchor page="sessions" anchor="sessions-that-keep-running" label="Sessions that keep running" />
                        </div>
                        <span className="form-hint">
                          {hasVariables
                            ? 'Not available for a session with environment variables.'
                            : 'Claude goes on working, and the session is back when you open Tether again.'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </details>

              {/* Overrides & Profile disclosure */}
              <details className="ns-disclosure" open={overridesSummary.active || undefined}>
                <summary className="ns-disclosure__summary">
                  <span className="ns-disclosure__title">
                    <span className="ns-disclosure__chev" aria-hidden="true">▸</span>
                    Overrides &amp; Profile
                  </span>
                  <span className={`ns-disclosure__badge ${overridesSummary.active ? 'ns-disclosure__badge--lit' : ''}`}>
                    {overridesSummary.text}
                  </span>
                </summary>
                <div className="ns-disclosure__body">
                  {profilePicker}

                  {/* Env var overrides */}
                  <div className="form-group">
                    <div className="form-label">
                      Environment variables
                      {Object.keys(inheritedVars).length > 0 && (
                        <span className="form-hint" style={{ display: 'inline', marginLeft: 8 }}>
                          ({Object.keys(inheritedVars).length} inherited)
                        </span>
                      )}
                    </div>
                    <div style={{ marginTop: 6 }}>
                      <EnvVarEditor
                        vars={sessionEnvVars}
                        onChange={setSessionEnvVars}
                        inheritedVars={inheritedVars}
                        cliTool={cliTool}
                        compact
                        vaultEnabled={vaultEnabled}
                      />
                    </div>
                  </div>

                  {/* CLI flags */}
                  <div className="form-group">
                    <div className="form-label">
                      CLI flags
                      {effectiveDefaultFlags.length > 0 && (
                        <span className="form-hint" style={{ display: 'inline', marginLeft: 8 }}>
                          ({effectiveDefaultFlags.length} from defaults)
                        </span>
                      )}
                    </div>
                    <div style={{ marginTop: 6 }}>
                      {effectiveDefaultFlags.length > 0 && (
                        <div style={{ marginBottom: 8 }}>
                          <span className="form-hint">Inherited from defaults (uncheck to disable):</span>
                          {effectiveDefaultFlags.map(f => (
                            <label key={f} className="form-radio-label" style={{ marginTop: 4, opacity: disabledFlags.has(f) ? 0.4 : 0.7 }}>
                              <input
                                type="checkbox"
                                checked={!disabledFlags.has(f)}
                                onChange={() => setDisabledFlags(prev => {
                                  const next = new Set(prev);
                                  next.has(f) ? next.delete(f) : next.add(f);
                                  return next;
                                })}
                              />
                              <code className="cli-flag-code">{f}</code>
                            </label>
                          ))}
                        </div>
                      )}
                      {selectedProfile && selectedProfileFlags.length > 0 && (
                        <div style={{ marginBottom: 8 }}>
                          <span className="form-hint">From profile (uncheck to disable):</span>
                          {selectedProfileFlags.map(f => (
                            <label key={`p-${f}`} className="form-radio-label" style={{ marginTop: 4, opacity: disabledFlags.has(f) ? 0.4 : 0.7 }}>
                              <input
                                type="checkbox"
                                checked={!disabledFlags.has(f)}
                                onChange={() => setDisabledFlags(prev => {
                                  const next = new Set(prev);
                                  next.has(f) ? next.delete(f) : next.add(f);
                                  return next;
                                })}
                              />
                              <code className="cli-flag-code">{f}</code>
                            </label>
                          ))}
                        </div>
                      )}
                      {sessionCliFlags.map(flag => (
                        <div key={flag} className="cli-flag-custom">
                          <code className="cli-flag-code">{flag}</code>
                          <button
                            className="env-editor-btn env-editor-btn--remove"
                            onClick={() => setSessionCliFlags(prev => prev.filter(f => f !== flag))}
                          >&times;</button>
                        </div>
                      ))}
                      <div className="form-row">
                        <input
                          className="form-input"
                          value={customFlag}
                          aria-label="Additional CLI flag"
                          onChange={e => setCustomFlag(e.target.value)}
                          placeholder="--flag-name"
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.stopPropagation();
                              const f = customFlag.trim();
                              if (f && !sessionCliFlags.includes(f)) {
                                setSessionCliFlags(prev => [...prev, f]);
                                setCustomFlag('');
                              }
                            }
                          }}
                        />
                        <button className="form-btn" onClick={() => {
                          const f = customFlag.trim();
                          if (f && !sessionCliFlags.includes(f)) {
                            setSessionCliFlags(prev => [...prev, f]);
                            setCustomFlag('');
                          }
                        }}>Add</button>
                      </div>
                    </div>
                  </div>
                </div>
              </details>

              {/* Repos root config */}
              {!isSSH && !isCoder && (
                <div className="form-group">
                  {!showRepoConfig && !reposRoot && (
                    <button
                      className="form-link"
                      onClick={() => setShowRepoConfig(true)}
                    >
                      Set repos directory for quick pick...
                    </button>
                  )}
                  {!showRepoConfig && reposRoot && (
                    <button
                      className="form-link"
                      onClick={() => { setShowRepoConfig(true); setReposRootInput(reposRoot); }}
                    >
                      Change repos directory ({reposRoot})
                    </button>
                  )}
                  {showRepoConfig && (
                    <div className="form-row">
                      <input
                        className="form-input"
                        aria-label="Repos directory"
                        value={reposRootInput}
                        onChange={e => setReposRootInput(e.target.value)}
                        placeholder="C:\repo"
                        onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); saveReposRoot(); } }}
                      />
                      <button className="form-btn" onClick={saveReposRoot}>Save</button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* === NEW FOLDER TAB === */}
          {activeTab === 'newfolder' && (
            <>
              {!reposRoot ? (
                <div className="form-group">
                  <span className="form-hint">
                    New folders are created under your repos directory. Set it to continue:
                  </span>
                  <div className="form-row" style={{ marginTop: 8 }}>
                    <input
                      className="form-input"
                      aria-label="Repos directory"
                      value={reposRootInput}
                      onChange={e => setReposRootInput(e.target.value)}
                      placeholder="C:\repo"
                      onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); saveReposRoot(); } }}
                    />
                    <button className="form-btn" onClick={saveReposRoot}>Save</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="form-group">
                    <label className="form-label" htmlFor={`${formId}-folder`}>Folder name</label>
                    <input id={`${formId}-folder`}
                      className="form-input"
                      value={newFolderName}
                      onChange={e => setNewFolderName(e.target.value)}
                      placeholder="my-new-project"
                      autoFocus
                      disabled={creatingNewFolder}
                    />
                    {newFolderFullPath && (
                      <span className="form-hint">
                        Will be created at: <code>{newFolderFullPath}</code>
                      </span>
                    )}
                  </div>

                  <div className="form-group">
                    <label className="form-radio-label" style={{ cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={createOnRemote || initGitOnNewFolder}
                        onChange={e => setInitGitOnNewFolder(e.target.checked)}
                        disabled={creatingNewFolder || createOnRemote}
                      />
                      <span>
                        Initialize as a git repository
                        {createOnRemote && (
                          <span className="form-hint" style={{ display: 'inline', marginLeft: 6 }}>
                            (required for remote)
                          </span>
                        )}
                      </span>
                    </label>
                  </div>

                  {gitProviders.length > 0 && (
                    <div className="form-group">
                      <label className="form-radio-label" style={{ cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={createOnRemote}
                          onChange={e => setCreateOnRemote(e.target.checked)}
                          disabled={creatingNewFolder}
                        />
                        <span>Create on remote provider</span>
                      </label>

                      {createOnRemote && (
                        <div style={{ marginTop: 8, paddingLeft: 12, borderLeft: '2px solid var(--accent)' }}>
                          <label className="form-label" htmlFor="newfolder-remote-provider">Provider</label>
                          <select
                            id="newfolder-remote-provider"
                            className="form-input"
                            value={remoteProviderId}
                            onChange={e => setRemoteProviderId(e.target.value)}
                            disabled={creatingNewFolder}
                          >
                            {gitProviders.map(p => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.type})
                              </option>
                            ))}
                          </select>

                          {selectedRemoteProvider?.type === 'ado' && (
                            <>
                              <label className="form-label" htmlFor="newfolder-ado-project" style={{ marginTop: 8 }}>Project</label>
                              <select
                                id="newfolder-ado-project"
                                className="form-input"
                                value={selectedAdoProjectId}
                                onChange={e => setSelectedAdoProjectId(e.target.value)}
                                disabled={creatingNewFolder || loadingAdoProjects}
                              >
                                <option value="">
                                  {loadingAdoProjects ? 'Loading projects...' : 'Select a project'}
                                </option>
                                {adoProjects.map(p => (
                                  <option key={p.id} value={p.id}>{p.name}</option>
                                ))}
                              </select>
                              {adoProjectsError && (
                                <span className="form-hint" style={{ color: 'var(--status-dead)' }}>{adoProjectsError}</span>
                              )}
                            </>
                          )}

                          <label className="form-label" htmlFor="newfolder-remote-desc" style={{ marginTop: 8 }}>Description (optional)</label>
                          <input
                            id="newfolder-remote-desc"
                            className="form-input"
                            value={remoteDescription}
                            onChange={e => setRemoteDescription(e.target.value)}
                            placeholder="Short summary"
                            disabled={creatingNewFolder}
                          />

                          <label className="form-radio-label" style={{ marginTop: 8, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={remoteIsPrivate}
                              onChange={e => setRemoteIsPrivate(e.target.checked)}
                              disabled={creatingNewFolder}
                            />
                            <span>Private</span>
                          </label>

                          <p className="form-hint" style={{ marginTop: 4 }}>
                            Creates the empty repo and wires <code>origin</code>. You push your first commit yourself.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="form-group">
                    <label className="form-label" htmlFor={`${formId}-label`}>Label (optional)</label>
                    <input id={`${formId}-label`}
                      className="form-input"
                      value={label}
                      onChange={e => setLabel(e.target.value)}
                      placeholder="Auto-generated from folder name"
                    />
                  </div>

                  <div className="form-group">
                    <button
                      className="form-link"
                      onClick={() => { setShowRepoConfig(true); setReposRootInput(reposRoot); }}
                    >
                      Change repos directory ({reposRoot})
                    </button>
                    {showRepoConfig && (
                      <div className="form-row" style={{ marginTop: 8 }}>
                        <input
                          className="form-input"
                          aria-label="Repos directory"
                          value={reposRootInput}
                          onChange={e => setReposRootInput(e.target.value)}
                          placeholder="C:\repo"
                          onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); saveReposRoot(); } }}
                        />
                        <button className="form-btn" onClick={saveReposRoot}>Save</button>
                      </div>
                    )}
                  </div>

                  {newFolderError && (
                    <div className="clone-error">{newFolderError}</div>
                  )}
                </>
              )}
            </>
          )}

          {/* === CLONE URL TAB === */}
          {activeTab === 'clone' && (
            <>
              <div className="form-group">
                <label className="form-label" htmlFor={`${formId}-git-url`}>Git URL</label>
                <input id={`${formId}-git-url`}
                  className="form-input"
                  value={cloneUrl}
                  onChange={e => setCloneUrl(e.target.value)}
                  placeholder="https://github.com/user/repo.git"
                  autoFocus
                  disabled={cloning}
                />
              </div>

              {isCoder ? (
                <CoderCloneTarget
                  envId={envId}
                  workspaces={coderWorkspaces}
                  loadingCoder={loadingCoder}
                  coderError={coderError}
                  refresh={() => envId && fetchCoderWorkspaces(envId)}
                  workspace={coderCloneWorkspace}
                  setWorkspace={setCoderCloneWorkspace}
                  clonePath={coderClonePath}
                  setClonePath={setCoderClonePath}
                  fullPath={coderCloneFullPath}
                  disabled={cloning}
                  showCreate={showCreateWorkspace}
                  onToggleCreate={toggleCreateWorkspace}
                  createProps={{
                    templates: coderTemplates,
                    loadingTemplates,
                    selectedTemplate,
                    setSelectedTemplate: handleSelectTemplate,
                    workspaceName: newWorkspaceName,
                    setWorkspaceName: setNewWorkspaceName,
                    params: templateParams,
                    loadingParams,
                    paramValues,
                    setParamValue,
                    creating: creatingWorkspace,
                    progress: createProgress,
                    error: createWorkspaceError,
                    onCreate: handleCreateWorkspace,
                  }}
                />
              ) : (
                <div className="form-group">
                  <label className="form-label" htmlFor={`${formId}-destination`}>Destination directory</label>
                  <div className="form-row">
                    <input id={`${formId}-destination`}
                      className="form-input"
                      value={cloneDestination}
                      onChange={e => setCloneDestination(e.target.value)}
                      placeholder="C:\repo"
                      disabled={cloning}
                    />
                    <button className="form-btn" disabled={cloning} onClick={async () => {
                      const dir = await window.electronAPI.dialog.openDirectory();
                      if (dir) setCloneDestination(dir);
                    }}>Browse</button>
                  </div>
                  {cloneFullPath && (
                    <span className="form-hint">{cloneFullPath}</span>
                  )}
                </div>
              )}

              <div className="form-group">
                <label className="form-label" htmlFor={`${formId}-label`}>Label (optional)</label>
                <input id={`${formId}-label`}
                  className="form-input"
                  value={label}
                  onChange={e => setLabel(e.target.value)}
                  placeholder={derivedRepoName || 'Auto-generated from repo name'}
                  disabled={cloning}
                />
              </div>

              {cloning && cloneProgress && (
                <div className="clone-progress">
                  <div className="clone-progress-label">{cloneProgress.message}</div>
                  <div className="clone-progress-bar">
                    <div className="clone-progress-fill" style={{ width: `${cloneProgress.percent}%` }} />
                  </div>
                </div>
              )}

              {cloneError && (
                <div className="clone-error">{cloneError}</div>
              )}
            </>
          )}

          {/* === PROVIDER TABS (Gitea / ADO) === */}
          {isProviderTab && (
            <>
              {matchingProviders.length > 1 && (
                <div className="form-group">
                  <label className="form-label" htmlFor={`${formId}-provider`}>Provider</label>
                  <select id={`${formId}-provider`}
                    className="form-input"
                    value={selectedProviderId}
                    onChange={e => {
                      setSelectedProviderId(e.target.value);
                      setProviderRepos([]);
                      setSelectedRepo(null);
                      setProviderSearchQuery('');
                    }}
                    disabled={cloning}
                  >
                    {matchingProviders.map(p => (
                      <option key={p.id} value={p.id}>{p.name} ({p.baseUrl})</option>
                    ))}
                  </select>
                </div>
              )}

              <div className="form-group">
                <label className="form-label" htmlFor={`${formId}-search`}>Search repos</label>
                <input id={`${formId}-search`}
                  className="form-input"
                  value={providerSearchQuery}
                  onChange={e => setProviderSearchQuery(e.target.value)}
                  placeholder="Search..."
                  autoFocus
                  disabled={cloning}
                />
              </div>

              <div className="form-group">
                {loadingRepos && <span className="form-hint">Loading...</span>}
                {!loadingRepos && repoError && (
                  <span className="clone-error">{repoError}</span>
                )}
                {!loadingRepos && !repoError && providerRepos.length === 0 && selectedProviderId && (
                  <span className="form-hint">No repos found. Try a different search.</span>
                )}
                {providerRepos.length > 0 && (
                  <div className="repo-list">
                    {providerRepos.map(repo => {
                      const selectRepo = () => {
                        setSelectedRepo(repo);
                        setCloneUrl(repo.cloneUrl);
                      };
                      return (
                      <div
                        key={repo.cloneUrl}
                        className={`repo-list-item ${selectedRepo?.cloneUrl === repo.cloneUrl ? 'repo-list-item--selected' : ''}`}
                        role="button"
                        tabIndex={0}
                        onClick={selectRepo}
                        onKeyDown={onKeyActivate(selectRepo)}
                      >
                        <div>
                          <span className="repo-list-item-name">{repo.fullName}</span>
                          {repo.isPrivate && <span className="repo-list-item-badge">private</span>}
                        </div>
                        {repo.description && (
                          <span className="repo-list-item-desc">{repo.description}</span>
                        )}
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {isCoder ? (
                <CoderCloneTarget
                  envId={envId}
                  workspaces={coderWorkspaces}
                  loadingCoder={loadingCoder}
                  coderError={coderError}
                  refresh={() => envId && fetchCoderWorkspaces(envId)}
                  workspace={coderCloneWorkspace}
                  setWorkspace={setCoderCloneWorkspace}
                  clonePath={coderClonePath}
                  setClonePath={setCoderClonePath}
                  fullPath={coderCloneFullPath}
                  disabled={cloning}
                  showCreate={showCreateWorkspace}
                  onToggleCreate={toggleCreateWorkspace}
                  createProps={{
                    templates: coderTemplates,
                    loadingTemplates,
                    selectedTemplate,
                    setSelectedTemplate: handleSelectTemplate,
                    workspaceName: newWorkspaceName,
                    setWorkspaceName: setNewWorkspaceName,
                    params: templateParams,
                    loadingParams,
                    paramValues,
                    setParamValue,
                    creating: creatingWorkspace,
                    progress: createProgress,
                    error: createWorkspaceError,
                    onCreate: handleCreateWorkspace,
                  }}
                />
              ) : (
                <div className="form-group">
                  <label className="form-label" htmlFor={`${formId}-destination`}>Destination directory</label>
                  <div className="form-row">
                    <input id={`${formId}-destination`}
                      className="form-input"
                      value={cloneDestination}
                      onChange={e => setCloneDestination(e.target.value)}
                      placeholder="C:\repo"
                      disabled={cloning}
                    />
                    <button className="form-btn" disabled={cloning} onClick={async () => {
                      const dir = await window.electronAPI.dialog.openDirectory();
                      if (dir) setCloneDestination(dir);
                    }}>Browse</button>
                  </div>
                  {selectedRepo && cloneDestination && (
                    <span className="form-hint">
                      {cloneDestination}{cloneDestination.includes('/') ? '/' : '\\'}{selectedRepo.fullName.split('/').pop()}
                    </span>
                  )}
                </div>
              )}

              <div className="form-group">
                <label className="form-label" htmlFor={`${formId}-label`}>Label (optional)</label>
                <input id={`${formId}-label`}
                  className="form-input"
                  value={label}
                  onChange={e => setLabel(e.target.value)}
                  placeholder={selectedRepo?.fullName.split('/').pop() || 'Auto-generated from repo name'}
                  disabled={cloning}
                />
              </div>

              {cloning && cloneProgress && (
                <div className="clone-progress">
                  <div className="clone-progress-label">{cloneProgress.message}</div>
                  <div className="clone-progress-bar">
                    <div className="clone-progress-fill" style={{ width: `${cloneProgress.percent}%` }} />
                  </div>
                </div>
              )}

              {cloneError && (
                <div className="clone-error">{cloneError}</div>
              )}
            </>
          )}
        </div>

        <div className="dialog-footer">
          {activeTab === 'local' && !isSSH && !isCoder && enableResumePicker && CLI_TOOL_REGISTRY[cliTool].historyProvider && (
            <button className="form-btn dialog-footer-secondary" disabled={!canCreateLocalSession || createWorktree || alwaysOn} title={alwaysOn ? 'An always-on session starts with a new conversation' : createWorktree ? 'Resume from the original directory without creating a new worktree' : 'Choose a previous conversation in this directory'} onClick={() => setResumeOpen(true)}>Resume conversation</button>
          )}
          <button className="form-btn" onClick={resetAndClose}>Cancel</button>
          {activeTab === 'local' ? (
            <button
              className="form-btn form-btn--primary"
              onClick={() => { void handleCreate(); }}
              disabled={!canCreateLocalSession}
            >
              {creatingWorktree ? 'Creating worktree...' : 'Create session'}
            </button>
          ) : activeTab === 'newfolder' ? (
            <button
              className="form-btn form-btn--primary"
              onClick={() => { void handleCreateNewFolder(); }}
              disabled={!canCreateNewFolderSession}
            >
              {creatingNewFolder ? 'Creating...' : 'Create session'}
            </button>
          ) : (
            <button
              className="form-btn form-btn--primary"
              onClick={handleClone}
              disabled={(() => {
                if (cloning) return true;
                if (activeTab === 'clone' && !cloneUrl.trim()) return true;
                if (isProviderTab && !selectedRepo) return true;
                if (isCoder) return !coderCloneWorkspace || !coderClonePath.trim();
                return !cloneDestination.trim();
              })()}
            >
              {cloning ? 'Cloning...' : 'Clone and create session'}
            </button>
          )}
        </div>
      </div>
    </div>
    {resumeOpen && <ResumeChatDialog isOpen workingDir={directory.trim()} cliTool={cliTool} onClose={() => setResumeOpen(false)} onPick={id => { void handleCreate(id); }} />}
    </>
  );
}
