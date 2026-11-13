/**
 * Delegation into modes (MSH-07): the pure rules and texts behind `new_task`,
 * `new_parallel_tasks` and `attempt_completion`, as in the Coding Agent
 * (`NewTaskTool.ts`, `NewParallelTasksTool.ts`, `delegation/depth.ts`, `exploreHelper.ts`,
 * `cancelledSubtaskResult.ts`). The sessions are made and watched by server-core
 * (`session-manager/delegation.ts`).
 *
 * Browser-safe: no Node dependencies.
 */

import { EXPLORE_MODE_SLUG, getModeBySlug, normalizeModeSlug } from './builtin.ts';
import type { ModeConfig } from './types.ts';

/** Sub-agents may be nested this deep below the person's chat (Coding Agent `subagents.maxDepth` default). */
export const MAX_DELEGATION_DEPTH = 3;

/** Walking further than this means the parent links form a loop. */
const MAX_WALK = 64;

/**
 * The number of delegations between a session and the root of its tree: 0 for a session with no
 * parent. `parentOf` answers a session's parent id. A loop ends the walk at the first repeated id.
 */
export function delegationDepth(sessionId: string, parentOf: (id: string) => string | undefined): number {
  const seen = new Set<string>([sessionId]);
  let depth = 0;
  let next = parentOf(sessionId);
  while (next && !seen.has(next) && depth < MAX_WALK) {
    seen.add(next);
    depth++;
    next = parentOf(next);
  }
  return depth;
}

/** The tool result for a delegation refused at the depth limit (Coding Agent `depthLimitRefusal`). */
export function depthLimitRefusal(depth: number, maxDepth = MAX_DELEGATION_DEPTH): string {
  return (
    `No sub-agent was started: you are ${depth} delegation level${depth === 1 ? '' : 's'} below the person's ` +
    `conversation, and sub-agents may only be nested ${maxDepth} level${maxDepth === 1 ? '' : 's'} deep. ` +
    'Do this work yourself with your own tools, and do not try to delegate it again.'
  );
}

/** The switch_mode refusal for the Explore helper (Coding Agent `exploreHelperSwitchRefusal`). */
export function exploreHelperSwitchRefusal(): string {
  return `The Explore helper (mode "${EXPLORE_MODE_SLUG}") is a sub-agent you delegate to, not a mode to work in: delegate the question with new_task (mode "${EXPLORE_MODE_SLUG}") instead of switching to it.`;
}

/** True for the built-in Explore helper (a folder or global mode of the same slug replaces it). */
export function isBuiltInExploreHelper(slug: string, customModes?: readonly ModeConfig[]): boolean {
  return slug === EXPLORE_MODE_SLUG && !(customModes?.some(mode => mode.slug === EXPLORE_MODE_SLUG) ?? false);
}

/**
 * The mode a sub-task may be delegated to, or why not: any listed mode and the Explore helper;
 * never the other hidden modes (Coordinator, Greenfield), which only the app starts.
 */
export function resolveDelegationMode(
  slug: string,
  customModes?: readonly ModeConfig[],
): { ok: true; mode: ModeConfig } | { ok: false; error: string } {
  const mode = getModeBySlug(normalizeModeSlug(slug.trim()), customModes);
  if (!mode) return { ok: false, error: `Invalid mode: ${slug}` };
  if (mode.hidden && mode.slug !== EXPLORE_MODE_SLUG) {
    return { ok: false, error: `The ${mode.name} mode ("${mode.slug}") cannot be delegated to: only the app starts it.` };
  }
  return { ok: true, mode };
}

/** A child session's name: the mode, then the first line of what it was asked. */
export function delegatedSessionName(mode: Pick<ModeConfig, 'name'>, message: string, name?: string): string {
  const first = (message.split(/\r?\n/).find(line => line.trim()) ?? '').trim();
  const what = name?.trim() || first;
  const short = what.length > 60 ? `${what.slice(0, 59)}…` : what;
  return short ? `${mode.name}: ${short}` : mode.name;
}

/** The message a sub-task starts with: the caller's message, and its starting to-do list. */
export function delegatedFirstMessage(message: string, todos?: string): string {
  if (!todos?.trim()) return message;
  return `${message}\n\nStart from this to-do list (keep it current as you work):\n${todos.trim()}`;
}

/** Sent once to a sub-task whose turn ended without `attempt_completion`. */
export const ATTEMPT_COMPLETION_NUDGE =
  'You are a sub-task another chat delegated to, and you have not handed your result back yet. ' +
  'If the task is done, call attempt_completion with its result now, then end your reply. ' +
  'If you cannot finish it, call attempt_completion with what you did and what stopped you.';

/** What `attempt_completion` answers the sub-task. */
export const ATTEMPT_COMPLETION_ACK =
  'Your result goes back to the chat that delegated this task as soon as this reply ends. End your reply now.';

/** How a sub-task ended. */
export type DelegatedOutcome =
  | { status: 'completed'; result: string; viaAttemptCompletion: boolean }
  | { status: 'stopped' }
  | { status: 'failed'; error: string };

/** The `Stopped` body for a sub-task stopped before it reported (Coding Agent `formatCancelledSubtaskResult`). */
export function formatCancelledSubtaskResult(mode: string): string {
  return ['## Stopped', '', `The **${mode}** subtask was stopped by the user before it reported a result.`, '', '## Verdict', '', 'cancelled'].join('\n');
}

/** A failed sub-task's body. */
export function formatFailedSubtaskResult(mode: string, error: string): string {
  return ['## Failed', '', `The **${mode}** subtask failed before it reported a result: ${error}`, '', '## Verdict', '', 'failed'].join('\n');
}

/**
 * What a delegating chat's `new_task` call is answered with when the user stopped the sub-task, or
 * the chain it is part of (Coding Agent `settleCancelledDelegation`): an error, so nothing the
 * sub-task did is taken as done.
 */
export function stoppedSubtaskToolResult(childId: string | undefined): string {
  return `${childId ? `Subtask ${childId}` : 'The subtask'} was stopped by the user before it reported a result. No work should be assumed complete. Wait for the user's instructions rather than retrying.`;
}

/** One child of a parallel batch the user stopped: `result` when it reported before the stop. */
export interface StoppedBatchChild {
  id: string;
  mode: string;
  result?: string;
}

/**
 * What the parent's `new_parallel_tasks` call is answered with when the user stops its batch
 * (Coding Agent `describeCancelledBatch`, verbatim): every child the stop ended is named, and a
 * child that reported before the stop hands its report back.
 */
export function describeCancelledBatch(children: readonly StoppedBatchChild[]): string {
  const stopped = children.filter((child) => child.result === undefined);
  const reported = children.filter((child) => child.result !== undefined);
  const lines = ['The parallel batch was stopped by the user before all of its subtasks reported.'];

  for (const child of stopped) {
    lines.push(`- Subtask ${child.id} (${child.mode}) was stopped by the user before it reported a result.`);
  }

  if (reported.length > 0) {
    lines.push('', 'These subtasks reported before the stop:');

    for (const child of reported) {
      lines.push('', `## ${child.mode} (${child.id})`, '', child.result!.trim());
    }

    lines.push('');
  }

  lines.push(
    "No work of a stopped subtask should be assumed complete. Wait for the user's instructions rather than retrying.",
  );

  return lines.join('\n');
}

/** One child's body in a result: its report, or what ended it. */
export function delegatedResultBody(modeSlug: string, outcome: DelegatedOutcome): string {
  switch (outcome.status) {
    case 'completed':
      return outcome.viaAttemptCompletion
        ? outcome.result
        : `${outcome.result || '(no reply)'}\n\n(The sub-task ended without attempt_completion: this is its last reply.)`;
    case 'stopped':
      return formatCancelledSubtaskResult(modeSlug);
    case 'failed':
      return formatFailedSubtaskResult(modeSlug, outcome.error);
  }
}

/** `new_task`'s answer once the child reported (the Coding Agent's subtask result text). */
export function formatSubtaskResult(childId: string, modeSlug: string, outcome: DelegatedOutcome): string {
  const body = delegatedResultBody(modeSlug, outcome);
  return outcome.status === 'completed' ? `Subtask ${childId} completed.\n\nResult:\n${body}` : `Subtask ${childId} ended.\n\n${body}`;
}

/** `new_parallel_tasks`' answer: one `## <mode> (<id>)` section per child, in call order (Coding Agent `formatParallelBatchAggregate`). */
export function formatParallelBatchAggregate(
  children: ReadonlyArray<{ id: string; modeSlug: string; outcome: DelegatedOutcome }>,
  options?: { teamRequested?: boolean },
): string {
  const sections: string[] = ['# Parallel batch complete', ''];
  if (options?.teamRequested) {
    sections.push('Agent Teams are not available in this app: the children ran independently, without team_message or team_tasks.', '');
  }
  for (const child of children) {
    sections.push(`## ${child.modeSlug} (${child.id})`, '', delegatedResultBody(child.modeSlug, child.outcome).trim(), '');
  }
  return sections.join('\n').trim();
}
