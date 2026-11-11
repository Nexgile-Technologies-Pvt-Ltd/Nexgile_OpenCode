/**
 * Schedule summary across workspaces: how many scheduled (SchedulerTick)
 * automations are switched on and when the next one runs. Shown in the
 * tray / menu-bar menu so the user can see what keeps running in the
 * background while the window is closed.
 */

import { Cron } from 'croner';
import type { AutomationsConfig } from './types.ts';

export interface ScheduleSummary {
  /** Enabled SchedulerTick automations with a cron expression. */
  scheduledCount: number;
  /** Epoch ms of the earliest upcoming run, or null when nothing is scheduled. */
  nextRunAt: number | null;
}

/** Next time a 5-field cron expression fires strictly after `from`, or null when it never does or is invalid. */
export function nextCronRun(cronExpr: string, timezone?: string, from: Date = new Date()): Date | null {
  try {
    return new Cron(cronExpr, timezone ? { timezone } : {}).nextRun(from);
  } catch {
    return null;
  }
}

/** Summarize the scheduled automations in a set of workspace configs. */
export function summarizeSchedules(
  configs: Iterable<AutomationsConfig | null | undefined>,
  from: Date = new Date(),
): ScheduleSummary {
  let scheduledCount = 0;
  let nextRunAt: number | null = null;
  for (const config of configs) {
    for (const matcher of config?.automations.SchedulerTick ?? []) {
      if (matcher.enabled === false || !matcher.cron) continue;
      // A Once task (PRJ-06) runs at its own time only; a past one has no next run.
      const once = matcher.runAt ? Date.parse(matcher.runAt) : NaN;
      if (matcher.runAt && (Number.isNaN(once) || once <= from.getTime())) continue;
      scheduledCount++;
      const next = matcher.runAt ? new Date(once) : nextCronRun(matcher.cron, matcher.timezone, from);
      if (next && (nextRunAt === null || next.getTime() < nextRunAt)) nextRunAt = next.getTime();
    }
  }
  return { scheduledCount, nextRunAt };
}
