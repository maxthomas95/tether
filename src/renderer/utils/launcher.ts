import { CLI_TOOL_REGISTRY } from '../../shared/cli-tools';
import { projectKey, type ProjectLaunch } from '../../shared/project-launches';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import type { MenuDef } from '../components/MenuBar';
import type { RecentProject } from './recent-projects';
import { abbreviatePath, pathBasename } from './paths';
import { FIELD_WEIGHTS, matchFields, type NamedSearchField } from './session-search';
import { statusLook } from './session-status';
import { isHomeGroup } from './sidebar-order';

export type LauncherSection = 'sessions' | 'projects' | 'commands';

export const LAUNCHER_SECTIONS: Record<LauncherSection, string> = {
  sessions: 'Open sessions',
  projects: 'Start a session in',
  commands: 'Commands',
};

export interface LauncherItem {
  id: string;
  section: LauncherSection;
  name: string;
  detail: string;
  /** Right-hand side: what Enter does, a status, or a shortcut. */
  hint: string;
  fields: NamedSearchField[];
  /** Status dot of an open session. */
  dotClass?: string;
  parked?: boolean;
  /** Listed before anything is typed. Everything else is found by typing. */
  featured: boolean;
  run: () => void;
  /** Shift+Enter: the same thing, with the choices open for editing. */
  runWithOptions?: () => void;
  /** Put this in the search box instead of closing. */
  narrowTo?: string;
}

export interface LauncherGroup { section: LauncherSection; items: LauncherItem[] }

/** Projects listed before anything is typed. */
const FEATURED_PROJECTS = 5;
/** A project or command this much weaker than the best match is noise from loose matching. */
const MIN_RELATIVE_SCORE = 0.65;

const SECTION_ORDER: LauncherSection[] = ['sessions', 'projects', 'commands'];

export function searchLauncher(query: string, items: readonly LauncherItem[]): LauncherGroup[] {
  const trimmed = query.trim();
  const group = (section: LauncherSection, members: LauncherItem[]) => ({ section, items: members });
  if (!trimmed) {
    return SECTION_ORDER.map(section => group(section, items.filter(item => item.section === section && item.featured)))
      .filter(({ items: members }) => members.length > 0);
  }
  const parkedOnly = trimmed.split(' ', 1)[0].toLowerCase() === 'is:parked';
  const text = parkedOnly ? trimmed.slice('is:parked'.length) : trimmed;
  const hits = items.flatMap((item, index) => {
    if (parkedOnly && !item.parked) return [];
    const { matched, score } = matchFields(text, item.fields);
    return matched ? [{ item, index, score }] : [];
  });
  const best = Math.max(0, ...hits.map(hit => hit.score));
  return SECTION_ORDER.map(section => {
    const members = hits.filter(hit => hit.item.section === section && (section === 'sessions' || hit.score >= best * MIN_RELATIVE_SCORE));
    members.sort((a, b) => b.score - a.score || a.index - b.index);
    return { ...group(section, members.map(hit => hit.item)), best: members[0]?.score ?? 0 };
  })
    .filter(({ items: members }) => members.length > 0)
    .sort((a, b) => b.best - a.best)
    .map(({ section, items: members }) => group(section, members));
}

function toolName(tool: ProjectLaunch['cliTool'], customCliBinary?: string): string {
  if (tool === 'custom' && customCliBinary) return customCliBinary;
  return tool === 'claude' ? 'Claude' : CLI_TOOL_REGISTRY[tool].displayName;
}

export function folderName(workingDir: string, type: EnvironmentInfo['type'], homeDir: string): string {
  if (type === 'coder') {
    const [workspace, folder = ''] = workingDir.split('::');
    const name = pathBasename(folder);
    return name && name !== '~' ? name : workspace;
  }
  return isHomeGroup(workingDir, [], { type, homeDir }) ? 'Home folder' : pathBasename(workingDir) || workingDir;
}

export function sessionItems(
  sessions: readonly SessionInfo[], environments: readonly EnvironmentInfo[], homeDir: string, activate: (sessionId: string) => void,
): LauncherItem[] {
  const byId = new Map(environments.map(environment => [environment.id, environment]));
  const local = environments.find(environment => environment.type === 'local');
  return sessions.map(session => {
    const environment = (session.environmentId ? byId.get(session.environmentId) : undefined) ?? local;
    const environmentName = environment?.name ?? 'Local';
    const look = statusLook(session, false);
    const home = isHomeGroup(session.workingDir, [], { type: environment?.type ?? 'local', homeDir });
    return {
      id: `session:${session.id}`,
      section: 'sessions' as const,
      name: session.label,
      detail: home ? environmentName : `${environmentName} · ${abbreviatePath(session.workingDir)}`,
      hint: look.text,
      dotClass: look.dotClass,
      parked: session.parked,
      featured: true,
      fields: [
        { key: 'label', text: session.label, weight: FIELD_WEIGHTS.label },
        { key: 'dir', text: session.workingDir, weight: FIELD_WEIGHTS.dir },
        { key: 'env', text: environmentName, weight: FIELD_WEIGHTS.env },
        { key: 'cli', text: session.cliTool ?? 'claude', weight: FIELD_WEIGHTS.cli },
      ],
      run: () => activate(session.id),
    };
  });
}

export interface ProjectActions {
  start: (launch: ProjectLaunch) => void;
  openDialog: (environmentId: string, workingDir: string) => void;
}

export function projectItems(
  launches: readonly ProjectLaunch[], recent: readonly RecentProject[], environments: readonly EnvironmentInfo[],
  homeDir: string, { start, openDialog }: ProjectActions,
): LauncherItem[] {
  const byId = new Map(environments.map(environment => [environment.id, environment]));
  const local = environments.find(environment => environment.type === 'local');
  const seen = new Set<string>();
  const rows: Array<{ environment: EnvironmentInfo; workingDir: string; launch?: ProjectLaunch }> = [];
  const add = (environmentId: string | undefined, workingDir: string, launch?: ProjectLaunch) => {
    const environment = environmentId ? byId.get(environmentId) : local;
    if (!environment) return;
    const key = projectKey(environment.id, workingDir);
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ environment, workingDir, launch });
  };
  for (const launch of launches) add(launch.environmentId, launch.workingDir, launch);
  // Folders used before Tether kept their settings: the dialog asks for those.
  for (const project of recent) add(project.environmentId, project.workingDir);

  return rows.map(({ environment, workingDir, launch }, index) => {
    const name = folderName(workingDir, environment.type, homeDir);
    const openOptions = () => openDialog(environment.id, workingDir);
    return {
      id: `project:${projectKey(environment.id, workingDir)}`,
      section: 'projects' as const,
      name,
      detail: launch
        ? `${environment.name} · ${toolName(launch.cliTool, launch.customCliBinary)}, same settings as last time`
        : `${environment.name} · ${abbreviatePath(workingDir)}`,
      hint: launch ? 'Starts now' : 'Choose settings',
      featured: index < FEATURED_PROJECTS,
      fields: [
        { key: 'name', text: name, weight: 0.95 },
        { key: 'dir', text: workingDir, weight: FIELD_WEIGHTS.dir },
        { key: 'env', text: environment.name, weight: FIELD_WEIGHTS.env },
      ],
      run: launch ? () => start(launch) : openOptions,
      runWithOptions: openOptions,
    };
  });
}

export interface ExtraCommand {
  name: string;
  shortcut?: string;
  keywords?: string;
  /** Listed before anything is typed. */
  featured?: boolean;
  run?: () => void;
  narrowTo?: string;
}

const FEATURED_MENU_ENTRIES = new Set(['New Session...', 'Settings...']);

/** Menu entries that make no sense from here, or that a slip of the Enter key should not run. */
const isLeftOut = (label: string) => label === 'Exit' || label.startsWith('Go to ');

/** Every usable menu entry, plus a few that have no menu entry of their own. */
export function commandItems(menus: readonly MenuDef[], extras: readonly ExtraCommand[], themeLabels: ReadonlySet<string>): LauncherItem[] {
  const command = ({ name, shortcut = '', keywords = '', featured = false, run = () => { /* narrows instead */ }, narrowTo }: ExtraCommand): LauncherItem => ({
    id: `command:${name}`, section: 'commands', name, detail: '', hint: shortcut, featured, run, narrowTo,
    fields: [{ key: 'name', text: name, weight: 0.9 }, ...(keywords ? [{ key: 'keywords', text: keywords, weight: 0.5 }] : [])],
  });
  const fromMenus = menus.flatMap(menu => menu.items.flatMap(item => {
    if (item.separator || item.disabled || item.danger || !item.onClick || isLeftOut(item.label)) return [];
    const label = item.label.replace(/\.\.\.$/, '');
    const name = themeLabels.has(item.label) ? `Theme: ${label}` : label;
    return [command({
      name: item.checked ? `${name} (on)` : name, shortcut: item.shortcut, featured: FEATURED_MENU_ENTRIES.has(item.label), run: item.onClick,
    })];
  }));
  return [...extras.map(command), ...fromMenus];
}
