/**
 * Scheduled tasks of an archived project (PRJ-04).
 *
 * Archiving a project pauses its scheduled tasks (SchedulerTick matchers with the
 * project's `projectId`) and remembers which ones were on, so Unarchive turns
 * exactly those back on. Deleting a project removes its scheduled tasks.
 *
 * These helpers work on the raw automations.json object (as read with
 * JSON.parse) and change it in place; the caller reads and writes the file.
 */

/** Raw automations.json shape: only the parts these helpers touch. */
export interface RawAutomationsConfig {
  automations?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Matcher id → whether it was on when the project was archived. */
export type ProjectScheduleStates = Record<string, boolean>;

type RawMatcher = Record<string, unknown>;

function scheduledMatchers(config: RawAutomationsConfig): RawMatcher[] {
  const list = config?.automations?.SchedulerTick;
  if (!Array.isArray(list)) return [];
  return list.filter((m): m is RawMatcher => !!m && typeof m === 'object' && !Array.isArray(m));
}

function belongsTo(matcher: RawMatcher, projectId: string): boolean {
  return matcher.projectId === projectId && typeof matcher.id === 'string' && matcher.id.length > 0;
}

/**
 * Turn off every scheduled task of the project. Returns each task's on/off state
 * from before, keyed by matcher id, for {@link restoreProjectSchedules}.
 */
export function pauseProjectSchedules(config: RawAutomationsConfig, projectId: string): ProjectScheduleStates {
  const states: ProjectScheduleStates = {};
  for (const matcher of scheduledMatchers(config)) {
    if (!belongsTo(matcher, projectId)) continue;
    states[matcher.id as string] = matcher.enabled !== false;
    matcher.enabled = false;
  }
  return states;
}

/**
 * Put the project's scheduled tasks back to the on/off state saved when it was
 * archived. A task with no saved state is left as it is. Returns how many tasks
 * were turned back on.
 */
export function restoreProjectSchedules(
  config: RawAutomationsConfig,
  projectId: string,
  states: ProjectScheduleStates | undefined,
): number {
  if (!states) return 0;
  let turnedOn = 0;
  for (const matcher of scheduledMatchers(config)) {
    if (!belongsTo(matcher, projectId)) continue;
    const wasOn = states[matcher.id as string];
    if (wasOn === undefined) continue;
    if (wasOn) {
      delete matcher.enabled;
      turnedOn++;
    } else {
      matcher.enabled = false;
    }
  }
  return turnedOn;
}

/**
 * Remove every automation that belongs to the project (any event, matched on
 * `projectId`). Events left with no automations are dropped. Returns how many
 * were removed.
 */
export function removeProjectAutomations(config: RawAutomationsConfig, projectId: string): number {
  const eventMap = config?.automations;
  if (!eventMap || typeof eventMap !== 'object') return 0;
  let removed = 0;
  for (const [event, list] of Object.entries(eventMap)) {
    if (!Array.isArray(list)) continue;
    const kept = list.filter((m) => !(m && typeof m === 'object' && (m as RawMatcher).projectId === projectId));
    removed += list.length - kept.length;
    if (kept.length === list.length) continue;
    if (kept.length === 0) delete eventMap[event];
    else eventMap[event] = kept;
  }
  return removed;
}

/** How many automations belong to the project (for the delete confirmation). */
export function countProjectAutomations(config: RawAutomationsConfig, projectId: string): number {
  const eventMap = config?.automations;
  if (!eventMap || typeof eventMap !== 'object') return 0;
  let count = 0;
  for (const list of Object.values(eventMap)) {
    if (!Array.isArray(list)) continue;
    for (const m of list) if (m && typeof m === 'object' && (m as RawMatcher).projectId === projectId) count++;
  }
  return count;
}
