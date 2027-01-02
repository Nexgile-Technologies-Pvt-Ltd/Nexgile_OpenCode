/**
 * Project-scoped schedules (issue #78, CW-60; COW-02; PRJ-06).
 *
 * A project schedule is a SchedulerTick automation with `projectId`: on each
 * run its prompt starts a new session bound to that project. This module
 * builds, edits and checks the automations.json entry the project page (or
 * `/schedule`) adds.
 *
 * A **Once** task carries `runAt` (an ISO time): it runs in that minute only, and
 * `disableDueOnceSchedules` turns it off once its time has come, whether it ran or
 * the app was closed then (the tab tells the two apart from the history).
 */

import { Cron } from 'croner';
import type { AutomationMatcher, PromptAction } from './types.ts';
import { parseGitHubTrigger, type GitHubTrigger } from '../threads/github-events.ts';

export interface ProjectScheduleInput {
  projectId: string;
  name?: string;
  prompt: string;
  /** 5-field cron. Ignored for a Once task (`runAt`), whose cron is derived from the time. */
  cron: string;
  timezone?: string;
  /** Once: the one time the task runs (ISO 8601). */
  runAt?: string;
  /**
   * AUT-2: the task has no times of its own (`cron` and `runAt` are empty): it runs when something starts it, its address, one of its
   * triggers or a GitHub event, or a person with **Run now**. Its entry has no `cron`, so no minute matches it.
   */
  noTimes?: boolean;
  /** THR-20: each run continues the task's own thread, or starts a new thread (the default). */
  runMode?: 'inside_thread' | 'new_thread';
  /** THR-20: a GitHub event that also starts a run; null removes it on an edit, absent keeps it. */
  githubTrigger?: GitHubTrigger | null;
  /** What a workspace task's runs may do: Plan (`safe`, the default) reads and reports, Auto (`guarded`) changes files. */
  permissionMode?: 'safe' | 'guarded';
}

/** A scheduled task's name: longer ones are cut, and the forms take no more. */
export const SCHEDULE_NAME_MAX = 120;
/** A scheduled task's prompt: longer ones are refused. */
export const SCHEDULE_PROMPT_MAX = 20_000;
const MAX_NAME_LENGTH = SCHEDULE_NAME_MAX;
const MAX_PROMPT_LENGTH = SCHEDULE_PROMPT_MAX;

/**
 * A scheduled task made from the app: a project's (with `projectId`) or, from `/schedule`
 * outside a project (COW-02), the workspace's.
 */
export type ScheduleInput = Omit<ProjectScheduleInput, 'projectId'> & { projectId?: string };

/** Parse a Once time; throws a readable error. `now` is checked only when given. */
function parseRunAt(runAt: string, now?: number): number {
  const at = Date.parse(runAt);
  if (Number.isNaN(at)) throw new Error(`Invalid date and time: ${runAt}`);
  if (now !== undefined && Math.floor(at / 60_000) <= Math.floor(now / 60_000)) {
    throw new Error('Pick a time in the future');
  }
  return at;
}

/** Throws a readable error when the input can't become a schedule. */
export function validateProjectScheduleInput(input: ProjectScheduleInput, now?: number): void {
  if (!input || typeof input !== 'object') throw new Error('Schedule is missing');
  if (typeof input.projectId !== 'string' || !input.projectId.trim()) throw new Error('A project schedule needs a project');
  validateScheduleInput(input, now);
}

/**
 * Throws a readable error when the input can't become a schedule (project optional).
 * Pass `now` to also refuse a Once time that has already passed (create and edit do).
 */
export function validateScheduleInput(input: ScheduleInput, now?: number): void {
  if (!input || typeof input !== 'object') throw new Error('Schedule is missing');
  if (input.projectId !== undefined && (typeof input.projectId !== 'string' || !input.projectId.trim())) throw new Error('Invalid project');
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) throw new Error('Describe what the task should do');
  if (prompt.length > MAX_PROMPT_LENGTH) throw new Error(`The task description is longer than ${MAX_PROMPT_LENGTH} characters`);
  if (input.name !== undefined && typeof input.name !== 'string') throw new Error('Invalid name');
  if (input.timezone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: input.timezone });
    } catch {
      throw new Error(`Unknown time zone: ${input.timezone}`);
    }
  }
  if (input.runMode !== undefined && input.runMode !== 'inside_thread' && input.runMode !== 'new_thread') throw new Error('Each run continues one thread or starts a new thread');
  if (input.githubTrigger) parseGitHubTrigger(input.githubTrigger);
  // Nobody is there to answer a question, so a run is never in a mode that asks, nor in one without any check
  if (input.permissionMode !== undefined && input.permissionMode !== 'safe' && input.permissionMode !== 'guarded') throw new Error('A scheduled task runs in Plan or in Auto');
  if (input.noTimes !== undefined && typeof input.noTimes !== 'boolean') throw new Error('Say whether the task has times of its own');
  if (input.noTimes) {
    if (input.runAt || (typeof input.cron === 'string' && input.cron.trim())) throw new Error('A task without times of its own has no schedule');
    return;
  }
  if (input.runAt !== undefined && input.runAt !== '') {
    if (typeof input.runAt !== 'string') throw new Error('Invalid date and time');
    parseRunAt(input.runAt, now);
    return;
  }
  const cron = typeof input.cron === 'string' ? input.cron.trim() : '';
  if (cron.split(/\s+/).length !== 5) throw new Error('Use a 5-field cron schedule: minute hour day-of-month month day-of-week');
  let next: Date | null;
  try {
    next = new Cron(cron, { paused: true }).nextRun();
  } catch (error) {
    throw new Error(`Invalid schedule: ${error instanceof Error ? error.message : String(error)}`);
  }
  // `0 0 31 2 *`: a task that waits for a 31 February would stand in the list and never run
  if (!next) throw new Error('This schedule never runs: no year has that date');
}

/** The cron of a Once time in its time zone: "M H D Mo *" (the year lives in `runAt`). */
export function cronForRunAt(runAt: string, timezone?: string): string {
  const at = new Date(parseRunAt(runAt));
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone || undefined,
    hourCycle: 'h23',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value ?? '0');
  return `${get('minute')} ${get('hour') % 24} ${get('day')} ${get('month')} *`;
}

/** True when `now` falls in the minute a Once task is due. */
export function isRunAtMinute(runAt: string, now: number = Date.now()): boolean {
  const at = Date.parse(runAt);
  return !Number.isNaN(at) && Math.floor(at / 60_000) === Math.floor(now / 60_000);
}

/**
 * A free name among `taken`: the name itself, else "Name (2)", "(3)", …, so runs
 * and notifications of tasks with the same name can be told apart.
 */
export function uniqueScheduleName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map(n => n.trim().toLowerCase()));
  const base = name.trim();
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/** The automations.json entry (under SchedulerTick) for a project schedule. */
export function buildProjectScheduleMatcher(input: ProjectScheduleInput, id: string, now?: number): AutomationMatcher & { id: string } {
  validateProjectScheduleInput(input, now);
  return buildScheduleMatcher(input, id, now);
}

/** The automations.json entry (under SchedulerTick) for a scheduled task, in a project or not. */
export function buildScheduleMatcher(input: ScheduleInput, id: string, now?: number): AutomationMatcher & { id: string } {
  validateScheduleInput(input, now);
  const prompt = input.prompt.trim();
  const name = input.name?.trim().slice(0, MAX_NAME_LENGTH);
  const action: PromptAction = { type: 'prompt', prompt };
  const runAt = input.runAt ? new Date(parseRunAt(input.runAt)).toISOString() : undefined;
  return {
    id,
    ...(name ? { name } : {}),
    ...(input.noTimes ? {} : { cron: runAt ? cronForRunAt(runAt, input.timezone) : input.cron.trim() }),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    ...(runAt ? { runAt } : {}),
    ...(input.projectId ? { projectId: input.projectId } : {}),
    ...(input.runMode === 'inside_thread' ? { runMode: 'inside_thread' as const } : {}),
    ...(input.githubTrigger ? { githubTrigger: parseGitHubTrigger(input.githubTrigger), githubTriggerSince: new Date(now ?? Date.now()).toISOString() } : {}),
    ...(input.permissionMode === 'guarded' ? { permissionMode: 'guarded' as const } : {}),
    actions: [action],
  };
}

/** What the form of a scheduled task changes: two people may have it open. */
export const SCHEDULE_FIELDS = ['name', 'prompt', 'cron', 'timezone', 'runAt', 'runMode', 'githubTrigger'] as const;

/** A task of automations.json with the fields and the values that its form begins from. */
export function scheduleAsTyped(task: Record<string, unknown>): Partial<Record<(typeof SCHEDULE_FIELDS)[number], unknown>> {
  const actions = Array.isArray(task.actions) ? (task.actions as Array<Record<string, unknown>>) : [];
  let githubTrigger: GitHubTrigger | undefined;
  try {
    if (task.githubTrigger) githubTrigger = parseGitHubTrigger(task.githubTrigger);
  } catch {
    // A hand-written one that does not hold: the form shows none either
  }
  return {
    name: task.name,
    prompt: actions.find(a => a?.type === 'prompt')?.prompt,
    cron: task.cron,
    timezone: task.timezone,
    runAt: task.runAt,
    runMode: task.runMode === 'inside_thread' ? 'inside_thread' : undefined,
    githubTrigger,
  };
}

/**
 * Edit a scheduled task in place (PRJ-06 **Edit**): name, prompt and schedule change;
 * the id, project, on/off state and every other setting (labels, permission mode, the
 * prompt action's model) stay. Editing a Once task to a new time turns it back on.
 */
export function applyScheduleEdit(
  existing: Record<string, unknown>,
  input: ScheduleInput,
  now?: number,
): Record<string, unknown> {
  const rebuilt = buildScheduleMatcher({ ...input, projectId: typeof existing.projectId === 'string' && existing.projectId ? existing.projectId : undefined }, String(existing.id ?? ''), now);
  const actions = Array.isArray(existing.actions) ? (existing.actions as Array<Record<string, unknown>>) : [];
  const promptIndex = actions.findIndex(a => a?.type === 'prompt');
  const nextActions = promptIndex >= 0
    ? actions.map((a, i) => (i === promptIndex ? { ...a, prompt: input.prompt.trim() } : a))
    : [...actions, { type: 'prompt', prompt: input.prompt.trim() }];

  const next: Record<string, unknown> = { ...existing, ...(rebuilt.cron === undefined ? {} : { cron: rebuilt.cron }), actions: nextActions };
  if (rebuilt.cron === undefined) {
    delete next.cron;
    // Its one time had come and switched it off: it goes on without one
    if (typeof existing.runAt === 'string' && Date.parse(existing.runAt) <= (now ?? Date.now())) delete next.enabled;
  }
  if (rebuilt.name) next.name = rebuilt.name;
  else delete next.name;
  if (rebuilt.timezone) next.timezone = rebuilt.timezone;
  else delete next.timezone;
  if (rebuilt.runAt) {
    next.runAt = rebuilt.runAt;
    if (existing.runAt !== rebuilt.runAt) delete next.enabled;
  } else {
    delete next.runAt;
  }
  // THR-20: how each run goes (absent: as it was).
  if (input.runMode === 'inside_thread') next.runMode = 'inside_thread';
  else if (input.runMode === 'new_thread') delete next.runMode;
  // THR-20: the GitHub event trigger (absent: as it was; null: removed). Its events count from the
  // save that adds it or puts it on another event; a filter edit keeps when it counts from.
  if (input.githubTrigger === null) {
    delete next.githubTrigger;
    delete next.githubTriggerSince;
  } else if (input.githubTrigger) {
    const trigger = parseGitHubTrigger(input.githubTrigger);
    const before = existing.githubTrigger as GitHubTrigger | undefined;
    next.githubTrigger = trigger;
    if (!before || before.event !== trigger.event || typeof existing.githubTriggerSince !== 'string') {
      next.githubTriggerSince = new Date(now ?? Date.now()).toISOString();
    }
  }
  return next;
}

/**
 * Turn off every Once task whose time has come (it ran in that minute, or the app was
 * closed then). Mutates the parsed automations.json and returns the ids it turned off.
 */
export function disableDueOnceSchedules(config: { automations?: Record<string, unknown> } | null | undefined, now: number = Date.now()): string[] {
  const scheduled = config?.automations?.SchedulerTick;
  if (!Array.isArray(scheduled)) return [];
  const changed: string[] = [];
  for (const matcher of scheduled as Array<Record<string, unknown>>) {
    if (!matcher || typeof matcher.runAt !== 'string' || matcher.enabled === false) continue;
    const at = Date.parse(matcher.runAt);
    if (Number.isNaN(at) || Math.floor(at / 60_000) > Math.floor(now / 60_000)) continue;
    matcher.enabled = false;
    changed.push(String(matcher.id ?? ''));
  }
  return changed;
}
