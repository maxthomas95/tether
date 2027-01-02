export interface BehaviorSummaryInput {
  alwaysOn: boolean;
  keepRunning: boolean;
  createWorktree: boolean;
}

export interface OverridesSummaryInput {
  profileName?: string | null;
  activeFlagCount: number;
  envCount: number;
}

export function formatBehaviorSummary(input: BehaviorSummaryInput): { text: string; active: boolean } {
  const parts: string[] = [];
  if (input.createWorktree) parts.push('Worktree');
  if (input.alwaysOn) parts.push('Always on');
  if (input.keepRunning) parts.push('Keep running');
  return parts.length > 0
    ? { text: parts.join(' · '), active: true }
    : { text: 'Standard', active: false };
}

export function formatOverridesSummary(input: OverridesSummaryInput): { text: string; active: boolean } {
  const parts: string[] = [];
  if (input.profileName) parts.push(input.profileName);
  if (input.activeFlagCount > 0) {
    parts.push(`${input.activeFlagCount} ${input.activeFlagCount === 1 ? 'flag' : 'flags'}`);
  }
  if (input.envCount > 0) {
    parts.push(`${input.envCount} env`);
  }
  return parts.length > 0
    ? { text: parts.join(' · '), active: true }
    : { text: 'None', active: false };
}
