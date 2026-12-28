/**
 * Delegation into modes (MSH-07), as in the Coding Agent:
 *
 * - `new_task`: start ONE sub-task in a mode with a message (and an optional to-do list). The
 *   caller waits: the sub-task runs as a child session of this one (shown under it), and its
 *   result is this call's answer.
 * - `new_parallel_tasks`: start several sub-tasks at once (at most {@link MAX_PARALLEL_CHILDREN});
 *   the answer is one report with a `## <mode> (<id>)` section per child.
 * - `attempt_completion`: how a sub-task hands its result back. Offered only to a session that
 *   was started by `new_task` / `new_parallel_tasks`.
 *
 * The sessions themselves are made by the backend (SessionManager) behind `ctx.delegation`.
 */

import type { DelegationTaskInput, SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

/** At most this many children per `new_parallel_tasks` call (Coding Agent `MAX_PARALLEL_CHILDREN`). */
export const MAX_PARALLEL_CHILDREN = 5;

/** One sub-task: the mode it runs in, what it is told, and an optional Markdown checklist. */
export interface DelegatedTaskArgs {
  mode: string;
  message: string;
  todos?: string | null;
  /** new_parallel_tasks only: a short name for the child. */
  name?: string | null;
}

export interface NewTaskArgs extends DelegatedTaskArgs {
  /** Run it beside you while you keep working (Coding Agent G3). */
  background?: boolean | null;
}

export interface MessageTaskArgs {
  task_id: string;
  message: string;
}

export interface NewParallelTasksArgs {
  tasks: DelegatedTaskArgs[];
  /** Agent Teams (Coding Agent): the children can message each other and share a task list. */
  team?: boolean | null;
  /** The team task list a team starts with (Coding Agent G9). */
  team_plan?: Array<{ title?: unknown; note?: unknown; blocked_by?: unknown }> | null;
  /** Coding Agent G9: the children run beside the caller, their results come as messages. */
  background?: boolean | null;
}

export interface AttemptCompletionArgs {
  result: string;
}

/** A to-do item of a sub-task's starting list. */
export interface DelegatedTodo {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
}

/**
 * The items of a Markdown checklist (`- [ ] a`, `- [x] b`, `- [-] c`), as the Coding Agent's
 * `parseMarkdownChecklist` reads them. Lines that are not checklist items are skipped; a plain
 * `- item` counts as pending.
 */
export function parseMarkdownChecklist(markdown: string): DelegatedTodo[] {
  const todos: DelegatedTodo[] = [];
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const checked = /^(?:[-*+]|\d+[.)])\s*\[([ xX\-~])\]\s*(.+)$/.exec(line);
    if (checked) {
      const mark = checked[1]!;
      const status = mark === 'x' || mark === 'X' ? 'completed' : mark === ' ' ? 'pending' : 'in_progress';
      todos.push({ content: checked[2]!.trim(), status });
      continue;
    }
    const plain = /^[-*+]\s+(.+)$/.exec(line);
    if (plain) todos.push({ content: plain[1]!.trim(), status: 'pending' });
  }
  return todos;
}

function cleanTask(task: Partial<DelegatedTaskArgs> | undefined, where: string): DelegationTaskInput | string {
  const mode = typeof task?.mode === 'string' ? task.mode.trim() : '';
  const message = typeof task?.message === 'string' ? task.message : '';
  if (!mode) return `${where}Missing value for required parameter 'mode'. Name the mode to delegate to (for example "code", "tester", "reviewer").`;
  if (!message.trim()) return `${where}Missing value for required parameter 'message'. Say what the sub-task must do and report.`;
  const todos = typeof task?.todos === 'string' && task.todos.trim() ? task.todos : undefined;
  if (todos !== undefined && parseMarkdownChecklist(todos).length === 0) {
    return `${where}Invalid todos format: must be a markdown checklist`;
  }
  const name = typeof task?.name === 'string' && task.name.trim() ? task.name.trim() : undefined;
  return { mode, message, ...(todos ? { todos } : {}), ...(name ? { name } : {}) };
}

export async function handleNewTask(ctx: SessionToolContext, args: NewTaskArgs): Promise<ToolResult> {
  if (!ctx.delegation) return errorResponse('new_task is not available in this context.');
  const task = cleanTask(args, '');
  if (typeof task === 'string') return errorResponse(task);
  try {
    const outcome = await ctx.delegation.newTask(args.background === true ? { ...task, background: true } : task);
    return outcome.ok ? successResponse(outcome.text) : errorResponse(outcome.error);
  } catch (error) {
    return errorResponse(`Failed to create the sub-task: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function handleNewParallelTasks(ctx: SessionToolContext, args: NewParallelTasksArgs): Promise<ToolResult> {
  if (!ctx.delegation) return errorResponse('new_parallel_tasks is not available in this context.');
  const raw = Array.isArray(args.tasks) ? args.tasks : [];
  if (raw.length === 0) return errorResponse("Missing value for required parameter 'tasks'. Give at least one sub-task (mode and message).");
  if (raw.length > MAX_PARALLEL_CHILDREN) {
    return errorResponse(`At most ${MAX_PARALLEL_CHILDREN} children per call: got ${raw.length}. No sub-task was started. Split the work into several calls, or run the rest with new_task.`);
  }
  const tasks: DelegationTaskInput[] = [];
  for (const [index, entry] of raw.entries()) {
    const task = cleanTask(entry, `tasks[${index}]: `);
    if (typeof task === 'string') return errorResponse(`${task} No sub-task was started.`);
    tasks.push(task);
  }
  try {
    // `team` as the Coding Agent's parser folds it: only true (or the string "true") is a team
    const team = args.team === true || (args.team as unknown) === 'true';
    // The plan is taken only when it is a list (the Coding Agent's parser attaches nothing else)
    const teamPlan = Array.isArray(args.team_plan) && args.team_plan.length > 0
      ? args.team_plan.map(item => ({
          title: typeof item?.title === 'string' ? item.title : '',
          note: typeof item?.note === 'string' ? item.note : null,
          blocked_by: typeof item?.blocked_by === 'string' ? item.blocked_by : null,
        }))
      : undefined;
    const outcome = await ctx.delegation.newParallelTasks({
      tasks,
      team,
      ...(args.background === true ? { background: true } : {}),
      ...(teamPlan ? { teamPlan } : {}),
    });
    return outcome.ok ? successResponse(outcome.text) : errorResponse(outcome.error);
  } catch (error) {
    return errorResponse(`Failed to create the sub-tasks: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** `message_task` (Coding Agent G4): a follow-up to one of this chat's own sub-agents, by its id. */
export async function handleMessageTask(ctx: SessionToolContext, args: MessageTaskArgs): Promise<ToolResult> {
  if (!ctx.delegation?.messageTask) return errorResponse('message_task is not available in this context.');
  const taskId = typeof args.task_id === 'string' ? args.task_id.trim() : '';
  const message = typeof args.message === 'string' ? args.message : '';
  if (!taskId) return errorResponse("Missing value for required parameter 'task_id'. Please retry with complete response.");
  if (!message.trim()) return errorResponse("Missing value for required parameter 'message'. Please retry with complete response.");
  try {
    const outcome = await ctx.delegation.messageTask({ taskId, message });
    return outcome.ok ? successResponse(outcome.text) : errorResponse(outcome.error);
  } catch (error) {
    return errorResponse(`Failed to message the sub-agent: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * `attempt_completion` (the Coding Agent's AttemptCompletionTool): in every chat. The result is
 * checked first (`checkCompletion`: a spec document changed since its checkpoint, a command claimed
 * as run that did not run, a report its mode's rules refuse…); a refused result is a corrective
 * error. An accepted one goes back to the chat that delegated this task, or, in a chat nobody
 * delegated, is the chat's answer to the user.
 */
export async function handleAttemptCompletion(ctx: SessionToolContext, args: AttemptCompletionArgs): Promise<ToolResult> {
  const result = typeof args.result === 'string' ? args.result.trim() : '';
  if (!result) return errorResponse("Missing value for required parameter 'result'. Please retry with complete response.");
  try {
    // A team member's unread teammate mail is read first (Coding Agent `handOverUnreadTeamMail`)
    const teamMail = ctx.team?.mailBeforeFinish?.();
    if (teamMail) return errorResponse(teamMail);
    // Background sub-agents still working are waited for first (Coding Agent G3)
    const background = await ctx.delegation?.waitForBackground?.();
    if (background) return errorResponse(background);
    // CWK-4: the agent that tries a change out says something about every line before it ends
    const unfinished = ctx.tryOut?.unfinished?.();
    if (unfinished) return errorResponse(unfinished);
    const refusal = await ctx.checkCompletion?.(result);
    if (refusal) return errorResponse(refusal);
    if (ctx.delegatedCompletion) return successResponse((await ctx.delegatedCompletion.complete(result)).message);
    if (ctx.completeTask) return successResponse((await ctx.completeTask(result)).message);
    return errorResponse('attempt_completion is not available in this window. Give your final answer in your reply instead.');
  } catch (error) {
    return errorResponse(`attempt_completion failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
