export type CliToolId = 'claude' | 'codex' | 'grok' | 'antigravity' | 'opencode' | 'copilot' | 'custom';

export type MaintainableCliTool = 'claude' | 'codex' | 'grok' | 'antigravity' | 'opencode';
export type CliUpdateMethod = 'native' | 'npm' | 'brew' | 'brew-latest' | 'winget';
export interface CliMaintenanceMethod {
  id: CliUpdateMethod;
  label: string;
  file: string;
  args: string[];
}

export interface CliToolDef {
  id: CliToolId;
  displayName: string;
  binaryName: string;
  supportsSessionResume: boolean;
  historyProvider?: Exclude<CliToolId, 'custom'>;
  commonFlags: Array<{ flag: string; label: string }>;
  launchOptions?: CliLaunchOption[];
  maintenance?: { methods: CliMaintenanceMethod[] };
  /** Newline key sequence for CLIs that submit modified Windows Enter. */
  win32ShiftEnterSequence?: string;
  /** Set for CLIs that can back Pip's AI quips. */
  pipQuips?: CliPipQuips;
}

export interface CliPipQuips {
  /** Company that receives Pip's request text. Named in the prompt-sharing consent. */
  recipient: string;
  /** The sign-in quips use, as shown in the chooser. */
  account: string;
}

export interface CliLaunchOption {
  flag: '--model' | '--agent' | '--effort';
  shortFlag?: '-m';
  label: string;
  placeholder: string;
  hint: string;
  /** Fixed value choices rendered as a select control instead of a text input. */
  choices?: ReadonlyArray<{ value: string; label: string }>;
}

/** Listed in the order the pickers and settings tabs show. */
export const CLI_TOOL_REGISTRY: Record<CliToolId, CliToolDef> = {
  claude: {
    id: 'claude',
    displayName: 'Claude Code',
    binaryName: 'claude',
    win32ShiftEnterSequence: '\n',
    launchOptions: [{ flag: '--model', label: 'Model', placeholder: 'CLI default', hint: 'Enter a model name or alias supported by your Claude installation. Leave empty to use Claude’s default.' }],
    maintenance: { methods: [
      { id: 'native', label: 'Claude updater (native / npm)', file: 'claude', args: ['update'] },
      { id: 'npm', label: 'npm global installation (latest)', file: 'npm', args: ['install', '-g', '@anthropic-ai/claude-code'] },
      { id: 'brew', label: 'Homebrew stable cask', file: 'brew', args: ['upgrade', '--cask', 'claude-code'] },
      { id: 'brew-latest', label: 'Homebrew latest cask', file: 'brew', args: ['upgrade', '--cask', 'claude-code@latest'] },
      { id: 'winget', label: 'WinGet installation', file: 'winget', args: ['upgrade', '--id', 'Anthropic.ClaudeCode', '--exact'] },
    ] },
    supportsSessionResume: true,
    historyProvider: 'claude',
    pipQuips: { recipient: 'Anthropic', account: 'Claude subscription' },
    commonFlags: [
      { flag: '--dangerously-skip-permissions', label: 'Skip permission prompts' },
      { flag: '--permission-mode plan', label: 'Plan mode (no edits)' },
      { flag: '--bare', label: 'Minimal mode (skip hooks/plugins)' },
      { flag: '--verbose', label: 'Verbose output' },
    ],
  },
  codex: {
    id: 'codex',
    displayName: 'Codex CLI',
    binaryName: 'codex',
    maintenance: { methods: [
      { id: 'native', label: 'Codex updater', file: 'codex', args: ['update'] },
      { id: 'npm', label: 'npm global installation (older releases)', file: 'npm', args: ['install', '-g', '@openai/codex@latest'] },
      { id: 'brew', label: 'Homebrew cask', file: 'brew', args: ['upgrade', '--cask', 'codex'] },
    ] },
    supportsSessionResume: true,
    historyProvider: 'codex',
    pipQuips: { recipient: 'OpenAI', account: 'ChatGPT sign-in' },
    commonFlags: [
      { flag: '--full-auto', label: 'Full auto mode' },
      { flag: '--search', label: 'Enable web search' },
      { flag: '--no-alt-screen', label: 'Disable alternate screen' },
      {
        flag: '--dangerously-bypass-approvals-and-sandbox',
        label: 'Bypass approvals and sandbox',
      },
    ],
  },
  grok: {
    id: 'grok',
    displayName: 'Grok Build',
    binaryName: 'grok',
    launchOptions: [
      { flag: '--model', shortFlag: '-m', label: 'Model', placeholder: 'CLI default', hint: 'Enter a model ID from `grok models`. Leave empty to use Grok’s configured default.' },
    ],
    maintenance: { methods: [
      { id: 'native', label: 'Grok updater', file: 'grok', args: ['update'] },
    ] },
    supportsSessionResume: true,
    historyProvider: 'grok',
    commonFlags: [
      { flag: '--always-approve', label: 'Approve all tool use' },
      { flag: '--permission-mode plan', label: 'Plan mode' },
      { flag: '--no-alt-screen', label: 'Disable alternate screen' },
      { flag: '--no-subagents', label: 'Disable subagents' },
    ],
  },
  // Google's replacement for Gemini CLI. The command is `agy`.
  antigravity: {
    id: 'antigravity',
    displayName: 'Antigravity CLI',
    binaryName: 'agy',
    launchOptions: [
      { flag: '--model', label: 'Model', placeholder: 'CLI default', hint: 'Enter a model ID from `agy models`. Leave empty to use Antigravity’s configured default.' },
      {
        flag: '--effort',
        label: 'Reasoning effort',
        placeholder: 'CLI default',
        hint: 'Overrides Antigravity’s reasoning effort for new sessions.',
        choices: [
          { value: '', label: 'CLI default' },
          { value: 'none', label: 'None' },
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
          { value: 'xhigh', label: 'Extra high (xhigh)' },
          { value: 'max', label: 'Max' },
        ],
      },
      { flag: '--agent', label: 'Agent', placeholder: 'CLI default', hint: 'Enter an agent from `agy agents`. Leave empty to use the default agent.' },
    ],
    maintenance: { methods: [
      { id: 'native', label: 'Antigravity updater', file: 'agy', args: ['update'] },
      { id: 'winget', label: 'WinGet installation', file: 'winget', args: ['upgrade', '--id', 'Google.AntigravityCLI', '--exact'] },
    ] },
    supportsSessionResume: true,
    historyProvider: 'antigravity',
    commonFlags: [
      { flag: '--dangerously-skip-permissions', label: 'Skip permission prompts' },
      { flag: '--mode plan', label: 'Plan mode' },
      { flag: '--mode accept-edits', label: 'Accept edits without asking' },
      { flag: '--sandbox', label: 'Run commands in a sandbox' },
    ],
  },
  opencode: {
    id: 'opencode',
    displayName: 'OpenCode',
    binaryName: 'opencode',
    launchOptions: [
      { flag: '--model', shortFlag: '-m', label: 'Model', placeholder: 'provider/model', hint: 'Use the provider/model identifier from OpenCode. Leave empty to use its configured default.' },
      { flag: '--agent', label: 'Agent', placeholder: 'CLI default', hint: 'Enter an agent available in your OpenCode configuration. Leave empty to use its default agent.' },
    ],
    maintenance: { methods: [
      { id: 'native', label: 'OpenCode updater (detects installation method)', file: 'opencode', args: ['upgrade'] },
    ] },
    supportsSessionResume: true,
    historyProvider: 'opencode',
    commonFlags: [
      { flag: '--continue', label: 'Continue last session' },
      { flag: '--pure', label: 'Run without external plugins' },
      { flag: '--print-logs', label: 'Print logs to stderr' },
    ],
  },
  copilot: {
    id: 'copilot',
    displayName: 'GitHub Copilot CLI',
    binaryName: 'copilot',
    supportsSessionResume: true,
    historyProvider: 'copilot',
    commonFlags: [
      { flag: '--yolo', label: 'Allow all tools, paths, and URLs' },
      { flag: '--plan', label: 'Plan mode (no execution)' },
      { flag: '--autopilot', label: 'Autopilot continuation' },
      { flag: '--allow-all-tools', label: 'Allow all tools without prompting' },
      { flag: '--no-banner', label: 'Hide startup banner' },
    ],
  },
  custom: {
    id: 'custom',
    displayName: 'Custom',
    binaryName: '',
    supportsSessionResume: false,
    commonFlags: [],
  },
};

function readLaunchOptionEntry(entry: string, option: CliLaunchOption): { matches: boolean; split: boolean; value: string } {
  const trimmed = entry.trim();
  for (const flag of [option.flag, option.shortFlag].filter(Boolean) as string[]) {
    if (trimmed === flag) return { matches: true, split: true, value: '' };
    if (trimmed.startsWith(flag) && /^[=\s]$/.test(trimmed[flag.length] || '')) {
      return { matches: true, split: false, value: trimmed.slice(flag.length + 1).trim() };
    }
  }
  return { matches: false, split: false, value: '' };
}

export function readCliLaunchOption(flags: string[], option: CliLaunchOption): string {
  let value = '';
  for (let index = 0; index < flags.length; index++) {
    const entry = readLaunchOptionEntry(flags[index], option);
    if (!entry.matches) continue;
    const candidate = unquoteLaunchValue(entry.split ? flags[index + 1] || '' : entry.value);
    if (isSafeCliLaunchValue(candidate)) value = candidate;
  }
  return value;
}

/** Edit one native launch option without tokenizing or rewriting manual presets. */
export function updateCliLaunchOption(flags: string[], option: CliLaunchOption, value: string): CliLaunchFlagsUpdate {
  const next = value.trim();
  if (next && !isSafeCliLaunchValue(next)) {
    return { flags, conflict: `${option.label} must be a single model or agent identifier.` };
  }
  const kept: string[] = [];
  for (let index = 0; index < flags.length; index++) {
    const entry = readLaunchOptionEntry(flags[index], option);
    if (!entry.matches) { kept.push(flags[index]); continue; }
    const candidate = unquoteLaunchValue(entry.split ? flags[index + 1] || '' : entry.value);
    if (!isSafeCliLaunchValue(candidate)) {
      return { flags, conflict: `Edit the manual ${option.flag} preset before using this control; it contains an incomplete value or additional arguments.` };
    }
    if (entry.split) index++;
  }
  if (next) kept.push(`${option.flag} ${next}`);
  return { flags: kept, conflict: null };
}

export function getCliBinary(cliTool: CliToolId, config: Record<string, unknown> = {}): string {
  if (cliTool === 'custom') {
    return (typeof config.cliBinary === 'string' && config.cliBinary.trim()) || 'claude';
  }
  return CLI_TOOL_REGISTRY[cliTool].binaryName;
}

export function toolSupportsResume(cliTool: CliToolId): boolean {
  return CLI_TOOL_REGISTRY[cliTool]?.supportsSessionResume ?? false;
}

export function getToolHistoryProvider(cliTool: CliToolId): CliToolDef['historyProvider'] {
  return CLI_TOOL_REGISTRY[cliTool]?.historyProvider;
}

export function toolSupportsHistory(cliTool: CliToolId): boolean {
  return Boolean(getToolHistoryProvider(cliTool));
}

export function buildCliArgsForTool(
  cliTool: CliToolId,
  cliArgs: string[] = [],
  options: {
    toolSessionId?: string | null;
    resumeToolSessionId?: string | null;
  } = {},
): string[] {
  // Grok takes Claude's flags: --session-id names a new conversation, --resume reopens one.
  if (cliTool === 'claude' || cliTool === 'grok') {
    const args = [...cliArgs];
    if (options.resumeToolSessionId) {
      args.push('--resume', options.resumeToolSessionId);
    } else if (options.toolSessionId) {
      args.push('--session-id', options.toolSessionId);
    }
    return args;
  }

  if (cliTool === 'codex' && options.resumeToolSessionId) {
    return ['resume', options.resumeToolSessionId, ...cliArgs];
  }

  if (cliTool === 'copilot' && options.resumeToolSessionId) {
    return ['--resume', options.resumeToolSessionId, ...cliArgs];
  }

  // OpenCode uses --session <id> (not --resume) to attach the TUI to an
  // existing conversation. See `opencode --help`.
  if (cliTool === 'opencode' && options.resumeToolSessionId) {
    return ['--session', options.resumeToolSessionId, ...cliArgs];
  }

  // Antigravity picks its own id for a new conversation; there is no flag to name one.
  if (cliTool === 'antigravity' && options.resumeToolSessionId) {
    return ['--conversation', options.resumeToolSessionId, ...cliArgs];
  }

  return [...cliArgs];
}

export type CodexReasoningEffort = string;

export interface CodexLaunchSelection {
  model?: string;
  profile?: string;
  reasoningEffort?: CodexReasoningEffort | '';
}

export interface CliLaunchFlagsUpdate {
  flags: string[];
  conflict: string | null;
}

export type CodexLaunchFlagsUpdate = CliLaunchFlagsUpdate;

const CLI_SAFE_VALUE_RE = /^[A-Za-z0-9._:@/+~[\]-]+$/;
const CODEX_SAFE_VALUE_RE = /^[A-Za-z0-9._:@/+~-]+$/;
const CLI_MAX_LAUNCH_VALUE_LENGTH = 128;

export function isSafeCliLaunchValue(value: string): boolean {
  return value.length > 0 && !value.startsWith('-') && value.length <= CLI_MAX_LAUNCH_VALUE_LENGTH && CLI_SAFE_VALUE_RE.test(value);
}

export function isSafeCodexLaunchValue(value: string): boolean {
  return isSafeCliLaunchValue(value) && CODEX_SAFE_VALUE_RE.test(value);
}

function codexConfigKey(entry: string): string | null {
  const trimmed = entry.trim();
  const match = /^(?:-c|--config)(?:\s+|=)([^=\s]+)=/.exec(trimmed);
  return match?.[1] ?? null;
}

function isCodexModelFlag(entry: string): boolean {
  const trimmed = entry.trim();
  return trimmed === '--model'
    || trimmed === '-m'
    || trimmed.startsWith('--model=')
    || trimmed.startsWith('--model ')
    || trimmed.startsWith('-m ');
}

function isCodexProfileFlag(entry: string): boolean {
  const trimmed = entry.trim();
  return trimmed === '--profile'
    || trimmed === '-p'
    || trimmed.startsWith('--profile=')
    || trimmed.startsWith('--profile ')
    || trimmed.startsWith('-p ');
}

function isCodexKnownLaunchConfig(entry: string): boolean {
  const key = codexConfigKey(entry);
  return key === 'model' || key === 'model_reasoning_effort';
}

function hasMultipleCodexFlags(entry: string): boolean {
  const flags = entry.match(/(?:^|\s)-{1,2}[A-Za-z][^\s=]*/g);
  return (flags?.length ?? 0) > 1;
}

function unquoteLaunchValue(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function readKnownCodexEntry(entry: string): { key: keyof CodexLaunchSelection; value: string } | { key: null; value: null; ambiguous: boolean } {
  const trimmed = entry.trim();
  if (!trimmed || hasMultipleCodexFlags(trimmed)) return { key: null, value: null, ambiguous: true };
  const modelEquals = /^--model=(.+)$/.exec(trimmed);
  const modelLong = /^--model\s+(\S.*)$/.exec(trimmed);
  const modelShort = /^-m\s+(\S.*)$/.exec(trimmed);
  const profileEquals = /^--profile=(.+)$/.exec(trimmed);
  const profileLong = /^--profile\s+(\S.*)$/.exec(trimmed);
  const profileShort = /^-p\s+(\S.*)$/.exec(trimmed);
  const config = /^(?:-c|--config)(?:\s+|=)([^=\s]+)=(.+)$/.exec(trimmed);

  if (modelEquals || modelLong || modelShort) {
    return { key: 'model', value: unquoteLaunchValue((modelEquals || modelLong || modelShort)?.[1] || '') };
  }
  if (profileEquals || profileLong || profileShort) {
    return { key: 'profile', value: unquoteLaunchValue((profileEquals || profileLong || profileShort)?.[1] || '') };
  }
  if (config?.[1] === 'model') {
    return { key: 'model', value: unquoteLaunchValue(config[2]) };
  }
  if (config?.[1] === 'model_reasoning_effort') {
    return { key: 'reasoningEffort', value: unquoteLaunchValue(config[2]) };
  }
  return { key: null, value: null, ambiguous: false };
}

export function readCodexLaunchFlags(flags: string[]): CodexLaunchSelection {
  const selection: CodexLaunchSelection = {};

  for (let index = 0; index < flags.length; index += 1) {
    const flag = flags[index];
    const trimmed = flag.trim();
    if (trimmed === '--model' || trimmed === '-m' || trimmed === '--profile' || trimmed === '-p') {
      const next = flags[index + 1]?.trim();
      if (next && isSafeCodexLaunchValue(unquoteLaunchValue(next))) {
        selection[trimmed === '--model' || trimmed === '-m' ? 'model' : 'profile'] = unquoteLaunchValue(next);
        index += 1;
      }
      continue;
    }
    if (trimmed === '-c' || trimmed === '--config') {
      const config = /^([^=\s]+)=(.+)$/.exec(flags[index + 1]?.trim() || '');
      if (config?.[1] === 'model' && isSafeCodexLaunchValue(unquoteLaunchValue(config[2]))) {
        selection.model = unquoteLaunchValue(config[2]);
        index += 1;
      } else if (config?.[1] === 'model_reasoning_effort' && isSafeCodexLaunchValue(unquoteLaunchValue(config[2]))) {
        selection.reasoningEffort = unquoteLaunchValue(config[2]);
        index += 1;
      }
      continue;
    }

    const known = readKnownCodexEntry(trimmed);
    if (known.key && isSafeCodexLaunchValue(known.value)) {
      selection[known.key] = known.value;
    }
  }

  return selection;
}

export function getCodexLaunchSettings(flags: string[]): { model?: string; reasoningEffort?: string; profile?: string } {
  const selection = readCodexLaunchFlags(flags);
  const result: { model?: string; reasoningEffort?: string; profile?: string } = {};
  if (selection.model && isSafeCodexLaunchValue(selection.model)) {
    result.model = selection.model;
  }
  if (selection.profile && isSafeCodexLaunchValue(selection.profile)) {
    result.profile = selection.profile;
  }
  if (selection.reasoningEffort && isSafeCodexLaunchValue(selection.reasoningEffort)) {
    result.reasoningEffort = selection.reasoningEffort;
  }
  return result;
}

export function updateCodexLaunchFlags(flags: string[], selection: CodexLaunchSelection): CodexLaunchFlagsUpdate {
  const hasUnsafeValue = [selection.model, selection.profile, selection.reasoningEffort]
    .some(value => value && !isSafeCodexLaunchValue(value));
  if (hasUnsafeValue) {
    return {
      flags: [...flags],
      conflict: 'Codex launch values can only use letters, numbers, dots, dashes, underscores, slashes, colons, plus, at signs, and tildes.',
    };
  }

  const next: string[] = [];
  for (let index = 0; index < flags.length; index += 1) {
    const flag = flags[index];
    const trimmed = flag.trim();
    if (!trimmed) {
      next.push(flag);
      continue;
    }
    if (hasMultipleCodexFlags(trimmed)) {
      return {
        flags: [...flags],
        conflict: `Manual Codex launch entry kept: ${flag}. Split it into one setting per entry before using guided controls.`,
      };
    }
    if (trimmed === '--model' || trimmed === '-m' || trimmed === '--profile' || trimmed === '-p') {
      const value = flags[index + 1]?.trim();
      if (!value || !isSafeCodexLaunchValue(unquoteLaunchValue(value))) {
        return {
          flags: [...flags],
          conflict: `Manual Codex launch entry kept: ${flag}. Remove it before using guided controls.`,
        };
      }
      index += 1;
      continue;
    }
    if (trimmed === '-c' || trimmed === '--config') {
      const config = /^([^=\s]+)=(.+)$/.exec(flags[index + 1]?.trim() || '');
      if (config?.[1] === 'model' || config?.[1] === 'model_reasoning_effort') {
        if (!isSafeCodexLaunchValue(unquoteLaunchValue(config[2]))) {
          return {
            flags: [...flags],
            conflict: `Manual Codex launch entry kept: ${flag} ${flags[index + 1] || ''}. Remove it before using guided controls.`,
          };
        }
        index += 1;
        continue;
      }
      next.push(flag);
      continue;
    }
    const known = readKnownCodexEntry(trimmed);
    if (known.key && isSafeCodexLaunchValue(known.value)) {
      continue;
    }
    if (isCodexModelFlag(trimmed) || isCodexProfileFlag(trimmed) || isCodexKnownLaunchConfig(trimmed)) {
      return {
        flags: [...flags],
        conflict: `Manual Codex launch entry kept: ${flag}. Remove it before using guided controls.`,
      };
    }
    next.push(flag);
  }

  if (selection.model) {
    next.push(`--model=${selection.model}`);
  }
  if (selection.profile) {
    next.push(`--profile=${selection.profile}`);
  }
  if (selection.reasoningEffort) {
    next.push(`-c model_reasoning_effort=${selection.reasoningEffort}`);
  }

  return { flags: next, conflict: null };
}
