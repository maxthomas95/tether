import { CLI_TOOL_REGISTRY, type CliToolId } from '../../shared/cli-tools';
import type { SessionHandoffContext } from '../../shared/workflows';

export const HANDOFF_CLI_CHOICES: ReadonlyArray<Exclude<CliToolId, 'custom'>> = [
  'claude',
  'codex',
  'antigravity',
  'grok',
  'opencode',
  'copilot',
];

export interface HandoffSelection {
  includeGitStatus: boolean;
  includeLastReply: boolean;
  includeDiffStat: boolean;
  note: string;
}

export function pickDefaultHandoffCli(sourceCli: CliToolId): Exclude<CliToolId, 'custom'> {
  if (sourceCli === 'claude') return 'codex';
  if (sourceCli === 'codex') return 'claude';
  return 'claude';
}

function buildGitContextSection(context: SessionHandoffContext, sourceName: string): string {
  const headerLines = [`## Context (handed off from ${sourceName})`];
  const commitWord = context.commitsSinceLaunch === 1 ? 'commit' : 'commits';
  const branchInfo = [
    context.gitBranch ? `Branch: ${context.gitBranch}` : null,
    context.baseCommit ? `Base: ${context.baseCommit.slice(0, 7)}` : null,
    context.commitsSinceLaunch > 0 ? `${context.commitsSinceLaunch} ${commitWord} since launch` : null,
  ].filter(Boolean).join(' · ');
  if (branchInfo) headerLines.push(branchInfo);
  if (context.gitStatusShort) {
    headerLines.push('Changed files:', context.gitStatusShort);
  } else {
    headerLines.push('Working tree: clean');
  }
  return headerLines.join('\n');
}

export function buildHandoffPrompt(context: SessionHandoffContext, selection: HandoffSelection): string {
  const sections: string[] = [];
  const note = selection.note.trim();
  if (note) sections.push(note);

  const sourceName = CLI_TOOL_REGISTRY[context.cliTool]?.displayName ?? context.cliTool;
  if (selection.includeGitStatus && context.isGitRepo) {
    sections.push(buildGitContextSection(context, sourceName));
  }

  if (selection.includeLastReply && context.lastReply) {
    sections.push(`## Previous assistant summary (${sourceName})\n${context.lastReply}`);
  }

  if (selection.includeDiffStat && context.diffStat) {
    sections.push(`## Diff summary\n${context.diffStat.slice(0, 4000)}`);
  }

  return sections.join('\n\n');
}
