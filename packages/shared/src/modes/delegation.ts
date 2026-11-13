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
import { formatTeamAppendix } from './agent-teams/format-team.ts';
import { TEAM_MESSAGE_TOOL, TEAM_TASKS_TOOL } from './agent-teams/format-team.ts';
import type { TeamSnapshot } from './agent-teams/types.ts';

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

/**
 * `new_parallel_tasks`' answer: one `## <mode> (<id>)` section per child, in call order (Coding
 * Agent `formatParallelBatchAggregate`). An Agent Team's record goes in the preamble, between the
 * title and the first child heading, never after the last child, as in the Coding Agent.
 * `teamNote`: why `team: true` was not applied (the Coding Agent says it in the call's first answer,
 * which this app folds into this one).
 */
export function formatParallelBatchAggregate(
  children: ReadonlyArray<{ id: string; modeSlug: string; outcome: DelegatedOutcome }>,
  options?: { team?: TeamSnapshot; teamNote?: string },
): string {
  const sections: string[] = ['# Parallel batch complete', ''];
  if (options?.teamNote) sections.push(options.teamNote, '');
  if (options?.team) sections.push(formatTeamAppendix(options.team).trimEnd(), '');
  for (const child of children) {
    sections.push(`## ${child.modeSlug} (${child.id})`, '', delegatedResultBody(child.modeSlug, child.outcome).trim(), '');
  }
  return sections.join('\n').trim();
}

/** Why a foreground `team: true` batch did not run as a team (Coding Agent `NewParallelTasksTool`, verbatim). */
export const TEAM_NOT_FORMED_NOTES = {
  needsTwo: 'team: true was not applied: an Agent Team needs at least 2 children, so this child runs on its own.',
  needsTwoPlan: 'team: true was not applied: an Agent Team needs at least 2 children, so this child runs on its own. team_plan was not applied either.',
  notFormed: 'The Agent Team could not be formed, so the children run as an independent batch and cannot message each other.',
} as const;

// ============================================================
// Background sub-tasks and message_task (Coding Agent G3, G4)
// ============================================================

/** How a background sub-agent's result is headed when it reaches the chat that started it. */
export const BACKGROUND_RESULT_LABEL = '"BACKGROUND SUB-AGENT RESULT"';

/** What the model is told when a background sub-agent starts (Coding Agent `backgroundStartedResult`). */
export function backgroundStartedResult(childId: string, mode: string): string {
  return `Started sub-agent ${childId} (${mode}) in the background. Keep working: its result reaches you as a message (${BACKGROUND_RESULT_LABEL}) on a later step, on its own, so do not message it to ask for its status. message_task with its id sends it more work or a correction meanwhile. attempt_completion waits for your background sub-agents to report before you finish: with nothing else to do, call it to wait for them.`;
}

/**
 * What the model is told when a batch starts in the background (Coding Agent `backgroundBatchResult`,
 * verbatim): who started, how their results reach it, and, for a team, that it is the team's lead
 * and what it can do as one. Both team tools are always on in this app (it has no setting that
 * turns them off), so the Coding Agent's "disabled in settings" sentences never apply.
 */
export function backgroundBatchResult(
  started: ReadonlyArray<{ taskId: string; mode: string }>,
  teamParams: { team?: TeamSnapshot; teamRequested: boolean; formsTeam: boolean; planned: boolean } = { teamRequested: false, formsTeam: false, planned: false },
): string {
  const { team } = teamParams;
  const count = started.length;
  const who = started.map((child) => `${child.taskId} (${child.mode})`).join(', ');
  const opening = `Started ${count} ${count === 1 ? 'sub-agent' : 'sub-agents'} in the background: ${who}.`;
  const results = `each one's result reaches you as a message (${BACKGROUND_RESULT_LABEL}) on a later step, on its own, so do not message them to ask for their status.`;
  const closing = 'attempt_completion waits for your background sub-agents to report before you finish: with nothing else to do, call it to wait for them.';
  if (!teamParams.teamRequested) {
    return `${opening} Keep working: ${results} message_task with an id sends that one more work or a correction meanwhile. ${closing}`;
  }
  if (!teamParams.formsTeam || !team) {
    const plan = teamParams.planned ? ' team_plan was not applied either.' : '';
    const why = !teamParams.formsTeam
      ? 'an Agent Team needs at least 2 children, so this one runs on its own.'
      : 'the Agent Team could not be formed, so they run as independent background sub-agents and cannot message each other.';
    return `${opening} team: true was not applied: ${why}${plan} Keep working: ${results} ${closing}`;
  }
  const members = team.members
    .map((member) => (member.lead ? `${member.name} = ${member.mode} (you)` : `${member.name} = ${member.mode}`))
    .join(', ');
  const channels = `You and they can message each other (${TEAM_MESSAGE_TOOL}, to a member by name or to "all") and share a team task list (${TEAM_TASKS_TOOL}). Their messages to you arrive on your next step.`;
  const plan = team.tasks.length > 0
    ? ` The task list starts with ${team.tasks.length} planned ${team.tasks.length === 1 ? 'item' : 'items'} (${team.tasks.map((item) => item.id).join(', ')}).`
    : '';
  return `${opening} They run as an Agent Team that you lead: you are its member "lead", working beside them. Members: ${members}. ${channels}${plan} Keep working: ${results} The team ends when the last member finishes or stops, and you then get its record. ${closing}`;
}

/** new_parallel_tasks' refusal of background children in worktree-isolated modes (Coding Agent, verbatim). */
export function backgroundBatchIsolationRefusal(modes: readonly string[]): string {
  return `No child was started: ${modes.map((mode) => `mode "${mode}"`).join(', ')} ${modes.length === 1 ? 'runs its sub-agents' : 'run their sub-agents'} in their own git worktree (isolation: worktree), which a background sub-agent cannot do. Call new_parallel_tasks again without background (you wait for their results), or pick modes without isolation.`;
}

/** What reaches a chat from the sub-agents it started in the background, or from the chat that started it. */
export interface BackgroundDelivery {
  kind: 'result' | 'stopped' | 'message';
  /** The sub-agent that reported or stopped, or the chat that sent the message */
  fromId: string;
  /** The sub-agent's mode slug (`result`, `stopped`) */
  mode?: string;
  /** The result, why it ended, or the message */
  text: string;
}

/** Each delivery as the model reads it (Coding Agent `backgroundDeliveryTexts`). */
export function backgroundDeliveryTexts(deliveries: readonly BackgroundDelivery[]): string[] {
  return deliveries.map((delivery) => {
    const who = `Subtask ${delivery.fromId}${delivery.mode ? ` (${delivery.mode})` : ''}`;
    switch (delivery.kind) {
      case 'result':
        return `BACKGROUND SUB-AGENT RESULT: ${who} completed.\n\nResult:\n${delivery.text}`;
      case 'stopped':
        return `BACKGROUND SUB-AGENT STOPPED: ${who} ended before it reported, so no result will come from it. ${delivery.text} message_task with its id runs it again from where it stopped; or do its work another way.`;
      case 'message':
        return `MESSAGE from the agent that started you in the background (it keeps working while you do). Take it into account, then carry on; your result still goes to it when you report with attempt_completion:\n\n${delivery.text}`;
    }
  });
}

/** Why a background sub-agent ended without a result, as its `stopped` delivery says it. */
export function backgroundStoppedReason(outcome: Exclude<DelegatedOutcome, { status: 'completed' }>): string {
  return outcome.status === 'stopped' ? 'It was stopped.' : `It failed: ${outcome.error}`;
}

/** What a sub-agent's conversation gets ahead of the caller's words (Coding Agent `followUpText`, verbatim). */
export function followUpText(message: string): string {
  return `FOLLOW-UP from the agent that delegated this task to you. Your last result reached it. Go on from where you stopped, with everything you already read and did, and do what this message asks. Then report again with attempt_completion, which sends your new result back to it:

${message}`;
}

/** One of the caller's sub-agents, as a refusal lists them. */
export interface OwnSubAgent {
  id: string;
  mode?: string;
  /** running, completed, stopped, failed */
  status?: string;
  task?: string;
}

function describeChild(child: OwnSubAgent): string {
  const title = child.task?.replace(/\s+/g, ' ').trim();
  const short = title && title.length > 60 ? `${title.slice(0, 59)}…` : title;
  return `${child.id} (${child.mode ?? '?'}, ${child.status ?? '?'}${short ? `: ${short}` : ''})`;
}

function yourSubAgents(children: readonly OwnSubAgent[]): string {
  return children.length > 0 ? `Your sub-agents: ${children.map(describeChild).join('; ')}.` : 'You have not started any sub-agent.';
}

/**
 * Whether the caller may message `childId`, and if not, the tool error that says why (Coding Agent
 * `messageTaskRefusal`): unknown, not its own, still running in the foreground, or isolated in a
 * worktree that was settled. A background sub-agent still working takes the message.
 */
export function messageTaskRefusal(params: {
  callerId: string;
  childId: string;
  child: { id: string; parentId?: string } | undefined;
  ownChildren: readonly OwnSubAgent[];
  /** It is running now. */
  live: boolean;
  /** It worked in a worktree of its own, settled when it reported. */
  isolated?: boolean;
  background?: boolean;
}): string | undefined {
  const { callerId, childId, child, ownChildren, live, isolated = false, background = false } = params;
  if (!child) return `No task has the id "${childId}", so nothing was sent. ${yourSubAgents(ownChildren)}`;
  if (child.parentId !== callerId) {
    return `Task "${childId}" is not one of your sub-agents, so nothing was sent: you can only message a sub-agent you started. ${yourSubAgents(ownChildren)}`;
  }
  if (!background && live) {
    return `Sub-agent ${childId} is still running, so nothing was sent. Its result will come to you when it reports; message it after that if you still need to.`;
  }
  if (isolated) {
    return `Sub-agent ${childId} worked in its own git worktree, which was settled when it reported, so it cannot run again. Start a new sub-agent with new_task for the follow-up, and include what it needs from that result.`;
  }
  return undefined;
}

/** message_task's answer when the background sub-agent still works (it reads it on its next step). */
export function messageDeliveredToBackground(childId: string): string {
  return `Delivered your message to background sub-agent ${childId}; it reads it on its next step. Keep working: its result still reaches you as a message when it reports.`;
}

/** message_task's answer when a background sub-agent that had reported runs again. */
export function messageResumedBackground(childId: string): string {
  return `Sent your message to background sub-agent ${childId}; it is running again in the background. Keep working: its new result reaches you as a message when it reports.`;
}

/** A background sub-task's approval request, declined at once (Coding Agent `BACKGROUND_SUBAGENT_REFUSAL`). */
export const BACKGROUND_SUBAGENT_REFUSAL =
  'Declined automatically: you run in the background, and nobody can approve anything for you while you do. Only what your approval settings already allow runs. Do not ask again: do this another way that needs no approval, or finish with attempt_completion and say in your result what still needs approval, so the agent that started you can do it.'

/** attempt_completion's refusal when background results reached the chat while it waited (Coding Agent `handOverBackgroundResults`). */
export const BACKGROUND_RESULTS_BEFORE_FINISH =
  'Results or messages reached you before you finished (they follow this result), so your result was NOT sent. Take them into account, then call attempt_completion again.';

/** new_task's refusal of a background sub-agent in a worktree-isolated mode. */
export function backgroundIsolationRefusal(mode: string): string {
  return `No child was started: mode "${mode}" runs its sub-agents in their own git worktree (isolation: worktree), which a background sub-agent cannot do. Call new_task again without background (you wait for its result), or pick a mode without isolation.`;
}
