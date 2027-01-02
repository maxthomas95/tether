export const IPC = {
  CLI_MAINTENANCE_START: 'cli-maintenance:start',
  CLI_MAINTENANCE_CANCEL: 'cli-maintenance:cancel',
  CLI_MAINTENANCE_INPUT: 'cli-maintenance:input',
  CLI_MAINTENANCE_RESIZE: 'cli-maintenance:resize',
  CLI_MAINTENANCE_DATA: 'cli-maintenance:data',
  CLI_MAINTENANCE_CHANGED: 'cli-maintenance:changed',
  // Renderer -> Main
  SESSION_CREATE: 'session:create',
  SESSION_STOP: 'session:stop',
  SESSION_INPUT: 'session:input',
  SESSION_RESIZE: 'session:resize',
  SESSION_LIST: 'session:list',
  SESSION_LAST_REPLY: 'session:last-reply',
  SESSION_RENAME: 'session:rename',
  SESSION_SET_PARKED: 'session:set-parked',
  SESSION_SET_GROUP: 'session:set-group',
  SESSION_REMOVE: 'session:remove',
  SESSION_VAULT_PREFLIGHT: 'session:vault-preflight',
  ENV_LIST: 'environment:list',
  ENV_CREATE: 'environment:create',
  ENV_UPDATE: 'environment:update',
  ENV_DELETE: 'environment:delete',
  ENV_REORDER: 'environment:reorder',
  ENV_HEALTH_CHECK: 'environment:health-check',
  CODER_LIST_WORKSPACES: 'coder:list-workspaces',
  CODER_LIST_TEMPLATES: 'coder:list-templates',
  CODER_GET_TEMPLATE_PARAMS: 'coder:get-template-params',
  CODER_CREATE_WORKSPACE: 'coder:create-workspace',
  CODER_CREATE_PROGRESS: 'coder:create-progress',
  PROFILE_LIST: 'profile:list',
  PROFILE_CREATE: 'profile:create',
  PROFILE_UPDATE: 'profile:update',
  PROFILE_DELETE: 'profile:delete',
  WORKSPACE_SAVE: 'workspace:save',
  WORKSPACE_LOAD: 'workspace:load',
  WORKSPACE_RECIPES_LIST: 'workspace-recipes:list',
  WORKSPACE_RECIPES_CAPTURE: 'workspace-recipes:capture',
  WORKSPACE_RECIPES_RENAME: 'workspace-recipes:rename',
  WORKSPACE_RECIPES_DELETE: 'workspace-recipes:delete',
  WORKSPACE_RECIPES_PREPARE_OPEN: 'workspace-recipes:prepare-open',
  ALWAYS_ON_LIST: 'always-on:list',
  ALWAYS_ON_CREATE: 'always-on:create',
  ALWAYS_ON_START_ALL: 'always-on:start-all',
  ALWAYS_ON_START: 'always-on:start',
  ALWAYS_ON_STOP: 'always-on:stop',
  ALWAYS_ON_RENAME: 'always-on:rename',
  ALWAYS_ON_REMOVE: 'always-on:remove',
  TRANSCRIPTS_LIST: 'transcripts:list',
  SUBAGENTS_LIST: 'subagents:list',
  SUBAGENTS_TRANSCRIPT: 'subagents:transcript',
  SUBAGENTS_SET_EXPANDED: 'subagents:set-expanded',
  SUBAGENTS_RELEASE_TRANSCRIPT: 'subagents:release-transcript',
  DIALOG_OPEN_DIRECTORY: 'dialog:open-directory',
  SCAN_REPOS_DIR: 'scan:repos-dir',
  CONFIG_GET: 'config:get',
  CONFIG_SET: 'config:set',
  CONFIG_SET_MANY: 'config:set-many',
  CONFIG_GET_DEFAULT_ENV_VARS: 'config:get-default-env-vars',
  CONFIG_SET_DEFAULT_ENV_VARS: 'config:set-default-env-vars',
  CONFIG_GET_DEFAULT_CLI_FLAGS: 'config:get-default-cli-flags',
  CONFIG_SET_DEFAULT_CLI_FLAGS: 'config:set-default-cli-flags',
  CONFIG_GET_DEFAULT_CLI_FLAGS_PER_TOOL: 'config:get-default-cli-flags-per-tool',
  CONFIG_SET_DEFAULT_CLI_FLAGS_FOR_TOOL: 'config:set-default-cli-flags-for-tool',

  REPOGROUP_GET_PREFS: 'repogroup:get-prefs',
  REPOGROUP_SET_PREFS: 'repogroup:set-prefs',

  SESSIONORDER_GET_PREFS: 'sessionorder:get-prefs',
  SESSIONORDER_SET_PREF: 'sessionorder:set-pref',

  TITLEBAR_UPDATE: 'titlebar:update',
  THEMES_LIST: 'themes:list',
  THEMES_RELOAD: 'themes:reload',
  THEMES_OPEN_FOLDER: 'themes:open-folder',

  // Git provider & clone
  GIT_PROVIDER_LIST: 'git:provider-list',
  GIT_PROVIDER_CREATE: 'git:provider-create',
  GIT_PROVIDER_UPDATE: 'git:provider-update',
  GIT_PROVIDER_DELETE: 'git:provider-delete',
  GIT_PROVIDER_TEST: 'git:provider-test',
  GIT_PROVIDER_REPOS: 'git:provider-repos',
  GIT_PROVIDER_LIST_PROJECTS: 'git:provider-list-projects',
  GIT_PROVIDER_CREATE_REPO: 'git:provider-create-repo',
  GIT_CLONE: 'git:clone',
  GIT_INIT: 'git:init',
  GIT_CREATE_FOLDER: 'git:create-folder',
  GIT_REMOTE_ADD: 'git:remote-add',
  GIT_WORKTREE_ADD: 'git:worktree-add',
  GIT_WORKTREE_REMOVE: 'git:worktree-remove',
  GIT_IS_REPO: 'git:is-repo',
  GIT_BRANCH_STATUS: 'git:branchStatus',

  // Vault
  VAULT_GET_CONFIG: 'vault:get-config',
  VAULT_SET_CONFIG: 'vault:set-config',
  VAULT_LOGIN: 'vault:login',
  VAULT_CANCEL_LOGIN: 'vault:cancel-login',
  VAULT_LOGOUT: 'vault:logout',
  VAULT_STATUS: 'vault:status',
  VAULT_TEST_REF: 'vault:test-ref',
  VAULT_LIST_KEYS: 'vault:list-keys',
  VAULT_LIST_FIELDS: 'vault:list-fields',
  VAULT_MIGRATE_SECRET: 'vault:migrate-secret',
  VAULT_LIST_PLAINTEXT: 'vault:list-plaintext',
  VAULT_WRITE_SECRET: 'vault:write-secret',

  // Docs
  DOCS_OPEN: 'docs:open',
  DOCS_THEME_CHANGED: 'docs:theme-changed',
  DOCS_NAVIGATE: 'docs:navigate',

  // Quota
  QUOTA_GET: 'quota:get',
  QUOTA_REFRESH: 'quota:refresh',
  QUOTA_SET_ENABLED: 'quota:set-enabled',
  QUOTA_CODEX_RESET: 'quota:codex-reset',

  // Usage
  USAGE_GET_SESSION: 'usage:get-session',
  USAGE_GET_ALL: 'usage:get-all',
  USAGE_REFRESH: 'usage:refresh',
  USAGE_REFRESH_PRICES: 'usage:refresh-prices',
  USAGE_EXPORT: 'usage:export',
  CODEX_ACCOUNT: 'codex:account',
  CODEX_CONFIGURATION: 'codex:configuration',
  PIP_COMMENT: 'pip:comment',
  PIP_CANCEL_COMMENT: 'pip:cancel-comment',
  PIP_BACKEND_STATUS: 'pip:backend-status',

  // Update
  UPDATE_CHECK: 'update:check',
  UPDATE_OPEN_RELEASE_PAGE: 'update:open-release',

  // Shell
  SHELL_OPEN_EXTERNAL: 'shell:open-external',
  SHELL_COMMAND_EXISTS: 'shell:command-exists',

  // Clipboard
  CLIPBOARD_WRITE_TEXT: 'clipboard:write-text',

  // Files for a session, and folders on its machine
  ATTACHMENT_DELIVER: 'attachment:deliver',
  ATTACHMENT_CANCEL: 'attachment:cancel',
  ATTACHMENT_PROGRESS: 'attachment:progress',
  REMOTE_FOLDERS_LIST: 'remote-folders:list',
  PROJECTS_LIST: 'projects:list',
  PROJECTS_REMEMBER: 'projects:remember',
  PROJECTS_FORGET: 'projects:forget',

  // SSH known hosts
  SSH_HOST_VERIFY_REQUEST: 'ssh:host-verify-request',
  SSH_HOST_VERIFY_RESPONSE: 'ssh:host-verify-response',
  KNOWN_HOSTS_LIST: 'known-hosts:list',
  KNOWN_HOSTS_DELETE: 'known-hosts:delete',

  // Keybindings
  KEYBINDINGS_GET: 'keybindings:get',
  KEYBINDINGS_SET: 'keybindings:set',
  KEYBINDINGS_RESET_ALL: 'keybindings:reset-all',

  // Notifications
  NOTIFICATIONS_GET_PREFS: 'notifications:get-prefs',
  NOTIFICATIONS_SET_PREFS: 'notifications:set-prefs',
  SESSION_SET_NOTIFICATIONS_MUTED: 'session:set-notifications-muted',
  TASKBAR_SET_BADGE: 'taskbar:set-badge',

  // Local GIF panel
  GIF_PANEL_GET_SETTINGS: 'gif-panel:get-settings',
  GIF_PANEL_UPDATE_SETTINGS: 'gif-panel:update-settings',
  GIF_PANEL_ADD_SOURCES: 'gif-panel:add-sources',
  GIF_PANEL_REMOVE_SOURCE: 'gif-panel:remove-source',
  GIF_PANEL_GET_LIBRARY: 'gif-panel:get-library',
  GIF_PANEL_READ_IMAGE: 'gif-panel:read-image',

  // Diagnostics
  DIAGNOSTICS_EXPORT: 'diagnostics:export',
  DIAGNOSTICS_OPEN_USER_DATA_FOLDER: 'diagnostics:open-user-data-folder',
  DIAGNOSTICS_OPEN_LOGS_FOLDER: 'diagnostics:open-logs-folder',
  DISPLAY_REPAIR: 'display:repair',

  // Main -> Renderer
  USAGE_UPDATED: 'usage:updated',
  QUOTA_UPDATED: 'quota:updated',
  UPDATE_AVAILABLE: 'update:available',
  SESSION_DATA: 'session:data',
  SESSION_STATE_CHANGE: 'session:state-change',
  SESSION_EXITED: 'session:exited',
  SESSION_UPDATED: 'session:updated',
  ALWAYS_ON_CHANGED: 'always-on:changed',
  ALWAYS_ON_SESSION: 'always-on:session',
  SUBAGENTS_UPDATED: 'subagents:updated',
  GIT_CLONE_PROGRESS: 'git:clone-progress',
  VAULT_STATUS_CHANGED: 'vault:status-changed',
  VAULT_EXPIRY_WARNING: 'vault:expiry-warning',
  /**
   * Main → renderer: user clicked a desktop notification. Renderer should
   * focus + select the session, matching the in-app session-click behavior.
   */
  NOTIFICATION_SESSION_SELECT: 'notifications:session-select',
} as const;
