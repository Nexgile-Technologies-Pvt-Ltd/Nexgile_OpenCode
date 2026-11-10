/**
 * The person approves a mode switch and a delegation (MSH-07), as in the Coding Agent, where
 * `switch_mode` and `new_task` / `new_parallel_tasks` wait for approval unless auto-approve
 * covers them.
 *
 * Here the permission level decides: Explore and Ask ask (once per call, or never again this
 * session after "Always Allow"); Guarded and Execute switch and delegate at once. The children of a
 * delegation run at the parent's level, so they ask for their own edits and commands in Ask.
 */

import { getModeBySlug } from '../../modes/builtin.ts';
import type { PermissionMode } from '../mode-types.ts';
import type { PermissionRemember } from './permission-remember.ts';

/** What an "Always Allow" on a mode switch remembers for the session. */
export const MODE_SWITCH_REMEMBER_KEY = 'mode:switch';
/** What an "Always Allow" on a delegation remembers for the session (new_task and new_parallel_tasks). */
export const DELEGATION_REMEMBER_KEY = 'mode:delegate';

export type DelegationToolKind = 'switch_mode' | 'new_task' | 'new_parallel_tasks';

/** Which of the MSH-07 tools a call is (bare or `mcp__session__` name), if any. */
export function delegationToolKind(toolName: string): DelegationToolKind | null {
  const bare = toolName.startsWith('mcp__session__') ? toolName.slice('mcp__session__'.length) : toolName;
  return bare === 'switch_mode' || bare === 'new_task' || bare === 'new_parallel_tasks' ? bare : null;
}

/** A mode's name for the prompt, or its slug when no built-in mode has it. */
function modeLabel(slug: unknown): string {
  if (typeof slug !== 'string' || !slug.trim()) return 'another';
  return getModeBySlug(slug.trim())?.name ?? slug.trim();
}

function firstLine(text: unknown, max = 120): string {
  const line = typeof text === 'string' ? (text.split(/\r?\n/).find(l => l.trim()) ?? '').trim() : '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export interface DelegationApprovalPrompt {
  promptType: 'mcp_mutation';
  description: string;
  command: string;
  remember: PermissionRemember;
}

/**
 * The prompt a mode switch or delegation needs at this permission level, or null when it runs
 * without one (Guarded, Execute, or approved with "Always Allow" earlier in the session).
 */
export function delegationApprovalPrompt(
  toolName: string,
  input: Record<string, unknown>,
  permissionMode: PermissionMode,
  isWhitelisted: (key: string) => boolean,
): DelegationApprovalPrompt | null {
  const kind = delegationToolKind(toolName);
  if (!kind) return null;
  if (permissionMode !== 'safe' && permissionMode !== 'ask') return null;
  const key = kind === 'switch_mode' ? MODE_SWITCH_REMEMBER_KEY : DELEGATION_REMEMBER_KEY;
  if (isWhitelisted(key)) return null;

  let description: string;
  if (kind === 'switch_mode') {
    const reason = firstLine(input.reason);
    description = `Switch to ${modeLabel(input.mode_slug)} mode${reason ? `: ${reason}` : ''}`;
  } else if (kind === 'new_task') {
    const what = firstLine(input.message);
    description = `Start a sub-task in ${modeLabel(input.mode)} mode${what ? `: ${what}` : ''}`;
  } else {
    const tasks = Array.isArray(input.tasks) ? input.tasks as Array<Record<string, unknown>> : [];
    const modes = tasks.map(task => modeLabel(task?.mode));
    description = `Start ${tasks.length} sub-task${tasks.length === 1 ? '' : 's'} at once: ${modes.join(', ')}`;
  }
  return { promptType: 'mcp_mutation', description, command: kind, remember: { kind: 'command', key } };
}
