import { app } from 'electron';
import type { DisplayRepairResult, DisplayRepairTrigger } from '../../shared/types';
import { createLogger } from '../logger';

const log = createLogger('display');

/**
 * Command-line switch of the taskbar Jump List task. A second Tether process
 * started with it asks the running one to repair its display, then exits.
 */
export const REPAIR_DISPLAY_SWITCH = '--repair-display';

/**
 * Chromium falls back to software rendering after a few GPU process crashes
 * in a short time, and ends the whole app once no fallback is left, which
 * here ends every session. A deliberately ended GPU process may count toward
 * that, so repairs are spaced out and capped for each run of the app.
 */
export const REPAIR_COOLDOWN_MS = 30_000;
export const MAX_REPAIRS_PER_RUN = 3;

interface ProcessMetricLike {
  pid: number;
  type: string;
}

export interface DisplayRepairDeps {
  getAppMetrics(): ProcessMetricLike[];
  kill(pid: number): void;
  now(): number;
}

/**
 * Restarts Chromium's GPU process. When the window stops repainting but the
 * app still runs (seen after `dwm.exe` crashed and restarted), ending only the
 * GPU process makes Chromium start a new one and redraw, while the PTYs,
 * which the main process owns, keep running.
 */
export function createDisplayRepair(deps: DisplayRepairDeps): (trigger: DisplayRepairTrigger) => DisplayRepairResult {
  let repairs = 0;
  let lastAt = Number.NEGATIVE_INFINITY;
  return (trigger) => {
    if (repairs >= MAX_REPAIRS_PER_RUN) {
      log.warn('Display repair refused: limit for this run reached', { trigger, repairs });
      return { ok: false, reason: 'limit' };
    }
    const now = deps.now();
    if (now - lastAt < REPAIR_COOLDOWN_MS) {
      log.info('Display repair skipped: one ran moments ago', { trigger });
      return { ok: false, reason: 'cooldown' };
    }
    const gpu = deps.getAppMetrics().find(metric => metric.type === 'GPU');
    if (!gpu) {
      log.warn('Display repair: no GPU process to restart', { trigger });
      return { ok: false, reason: 'no-gpu-process' };
    }
    lastAt = now;
    try {
      deps.kill(gpu.pid);
    } catch (err) {
      log.warn('Display repair failed to end the GPU process', {
        trigger, error: err instanceof Error ? err.message : String(err),
      });
      return { ok: false, reason: 'failed' };
    }
    repairs += 1;
    log.warn('Restarted the GPU process to repair the display', { trigger, repairs });
    return { ok: true };
  };
}

export const repairDisplay = createDisplayRepair({
  getAppMetrics: () => app.getAppMetrics(),
  kill: pid => process.kill(pid),
  now: () => Date.now(),
});

interface KeyInputLike {
  type: string;
  key: string;
  control: boolean;
  meta: boolean;
  shift: boolean;
  alt: boolean;
  isAutoRepeat: boolean;
}

/**
 * Ctrl+Shift+F5 (Cmd+Shift+F5 on macOS). The main process sees keystrokes
 * before the renderer does, so this works while nothing on screen updates.
 */
export function isRepairDisplayShortcut(input: KeyInputLike): boolean {
  return input.type === 'keyDown' && !input.isAutoRepeat && input.key === 'F5' &&
    (input.control || input.meta) && input.shift && !input.alt;
}

/** Whether a second instance was started from the Repair display task. */
export function isRepairDisplayRequest(argv: readonly string[], additionalData: unknown): boolean {
  if (typeof additionalData === 'object' && additionalData !== null &&
    (additionalData as { repairDisplay?: unknown }).repairDisplay === true) {
    return true;
  }
  return argv.includes(REPAIR_DISPLAY_SWITCH);
}

interface UserTasksHost {
  setUserTasks(tasks: Electron.Task[]): boolean;
}

/**
 * Adds **Repair display** to the taskbar icon's Jump List (Windows,
 * installed builds), so a repair can be asked for while the window cannot be
 * used at all. Re-registered at every launch, so the task follows the
 * installed version's executable after an update.
 */
export function registerRepairDisplayTask(host: UserTasksHost, execPath: string): void {
  const ok = host.setUserTasks([{
    program: execPath,
    arguments: REPAIR_DISPLAY_SWITCH,
    iconPath: execPath,
    iconIndex: 0,
    title: 'Repair display',
    description: 'Redraw a Tether window that stopped updating, keeping its sessions',
  }]);
  if (!ok) log.warn('Could not add the Repair display task to the Jump List');
}
