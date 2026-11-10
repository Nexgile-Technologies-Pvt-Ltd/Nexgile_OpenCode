/**
 * Project-scoped schedules (issue #78, CW-60).
 *
 * A project schedule is a SchedulerTick automation with `projectId`: on each
 * run its prompt starts a new session bound to that project. This module
 * builds and checks the automations.json entry the project page adds.
 */

import { Cron } from 'croner';
import type { AutomationMatcher, PromptAction } from './types.ts';

export interface ProjectScheduleInput {
  projectId: string;
  name?: string;
  prompt: string;
  cron: string;
  timezone?: string;
}

const MAX_NAME_LENGTH = 120;
const MAX_PROMPT_LENGTH = 20_000;

/**
 * A scheduled task made from the app: a project's (with `projectId`) or, from `/schedule`
 * outside a project (COW-02), the workspace's.
 */
export type ScheduleInput = Omit<ProjectScheduleInput, 'projectId'> & { projectId?: string };

/** Throws a readable error when the input can't become a schedule. */
export function validateProjectScheduleInput(input: ProjectScheduleInput): void {
  if (!input || typeof input !== 'object') throw new Error('Schedule is missing');
  if (typeof input.projectId !== 'string' || !input.projectId.trim()) throw new Error('A project schedule needs a project');
  validateScheduleInput(input);
}

/** Throws a readable error when the input can't become a schedule (project optional). */
export function validateScheduleInput(input: ScheduleInput): void {
  if (!input || typeof input !== 'object') throw new Error('Schedule is missing');
  if (input.projectId !== undefined && (typeof input.projectId !== 'string' || !input.projectId.trim())) throw new Error('Invalid project');
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) throw new Error('Describe what the task should do');
  if (prompt.length > MAX_PROMPT_LENGTH) throw new Error(`The task description is longer than ${MAX_PROMPT_LENGTH} characters`);
  if (input.name !== undefined && typeof input.name !== 'string') throw new Error('Invalid name');
  const cron = typeof input.cron === 'string' ? input.cron.trim() : '';
  if (cron.split(/\s+/).length !== 5) throw new Error('Use a 5-field cron schedule: minute hour day-of-month month day-of-week');
  try {
    new Cron(cron, { paused: true });
  } catch (error) {
    throw new Error(`Invalid schedule: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (input.timezone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: input.timezone });
    } catch {
      throw new Error(`Unknown time zone: ${input.timezone}`);
    }
  }
}

/** The automations.json entry (under SchedulerTick) for a project schedule. */
export function buildProjectScheduleMatcher(input: ProjectScheduleInput, id: string): AutomationMatcher & { id: string } {
  validateProjectScheduleInput(input);
  return buildScheduleMatcher(input, id);
}

/** The automations.json entry (under SchedulerTick) for a scheduled task, in a project or not. */
export function buildScheduleMatcher(input: ScheduleInput, id: string): AutomationMatcher & { id: string } {
  validateScheduleInput(input);
  const prompt = input.prompt.trim();
  const name = input.name?.trim().slice(0, MAX_NAME_LENGTH);
  const action: PromptAction = { type: 'prompt', prompt };
  return {
    id,
    ...(name ? { name } : {}),
    cron: input.cron.trim(),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    ...(input.projectId ? { projectId: input.projectId } : {}),
    actions: [action],
  };
}
