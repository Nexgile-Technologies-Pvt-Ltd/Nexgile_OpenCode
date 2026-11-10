/**
 * A project's tools (PRJ-08): which workspace sources and skills its sessions are offered.
 *
 * Every source and skill starts on. A switch turned off takes it out of the project's
 * sessions: it is not offered in the composer, and the agent cannot turn it on or call it.
 * With "Only the ones I switched on", a source or skill added later is off for the project
 * until it is switched on. Switching one on approves nothing: the per-task Sources menu and
 * the usual permission prompts still apply inside the set.
 *
 * Pure, so the renderer and the server share it.
 */

/** The switches for one kind of tool (sources or skills). */
export interface ProjectToolList {
  /** "Only the ones I switched on": a slug without a switch is off. Absent = off (new ones are on). */
  onlySwitchedOn?: boolean;
  /** Slug → on/off. A slug without an entry follows `onlySwitchedOn`. */
  switches?: Record<string, boolean>;
}

/** Stored on the project as `tools`. Absent = every source and skill is on. */
export interface ProjectTools {
  sources?: ProjectToolList;
  skills?: ProjectToolList;
}

export type ProjectToolKind = keyof ProjectTools;

/** The key a skill is switched by: its slug, without a plugin or workspace qualifier. */
export function skillSwitchKey(slug: string): string {
  const parts = slug.split(':');
  return parts[parts.length - 1] ?? slug;
}

/** Whether `slug` is on for the project. */
export function isProjectToolOn(tools: ProjectTools | undefined, kind: ProjectToolKind, slug: string): boolean {
  const list = tools?.[kind];
  if (!list) return true;
  const key = kind === 'skills' ? skillSwitchKey(slug) : slug;
  return list.switches?.[key] ?? !list.onlySwitchedOn;
}

/** The items that are on for the project, in their order. */
export function filterProjectTools<T>(
  tools: ProjectTools | undefined,
  kind: ProjectToolKind,
  items: readonly T[],
  slugOf: (item: T) => string,
): T[] {
  if (!tools?.[kind]) return [...items];
  return items.filter(item => isProjectToolOn(tools, kind, slugOf(item)));
}

/** True when the project narrows nothing: every source and skill is on, now and later. */
export function projectToolsAreOpen(tools: ProjectTools | undefined): boolean {
  return (['sources', 'skills'] as const).every(kind => {
    const list = tools?.[kind];
    return !list || (!list.onlySwitchedOn && Object.values(list.switches ?? {}).every(Boolean));
  });
}

/** Turn one source or skill on or off for the project. */
export function setProjectToolSwitch(
  tools: ProjectTools | undefined,
  kind: ProjectToolKind,
  slug: string,
  on: boolean,
): ProjectTools {
  const list = tools?.[kind] ?? {};
  const key = kind === 'skills' ? skillSwitchKey(slug) : slug;
  return { ...tools, [kind]: { ...list, switches: { ...list.switches, [key]: on } } };
}

/**
 * Turn "Only the ones I switched on" on or off. Turning it on keeps what is on now on
 * (each slug in `currentSlugs` without a switch gets one), so only ones added later are off.
 */
export function setProjectToolsOnlySwitchedOn(
  tools: ProjectTools | undefined,
  kind: ProjectToolKind,
  onlySwitchedOn: boolean,
  currentSlugs: readonly string[] = [],
): ProjectTools {
  const list = tools?.[kind] ?? {};
  const switches = { ...list.switches };
  if (onlySwitchedOn && !list.onlySwitchedOn) {
    for (const slug of currentSlugs) {
      const key = kind === 'skills' ? skillSwitchKey(slug) : slug;
      if (!(key in switches)) switches[key] = true;
    }
  }
  return { ...tools, [kind]: { ...list, onlySwitchedOn, switches } };
}
