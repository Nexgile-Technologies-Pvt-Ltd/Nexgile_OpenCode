/**
 * Settings → Skills (SKL-05, the Coding Agent's SK-2): each skill On, Name only, Only when
 * I type /name, or Off, kept for this machine or for this workspace.
 *
 * - On: the agent's skill list has its name and description.
 * - Name only: the list has its name (and location) without its description.
 * - Slash only: never in the agent's list; the user still runs it as `/name` (or mentions it).
 * - Off: not offered at all: not in the list, the `/` menu, mentions or the Skill tool.
 *
 * This machine's choices are `skillOverrides` in the app's config.json; this workspace's are
 * `skillOverrides` in the workspace's own config.json (never in a project folder, so a clone
 * never brings one). A missing entry means On; the workspace's entry wins over the machine's.
 *
 * Pure data and functions: safe to import from the renderer.
 */

export const SKILL_OVERRIDE_STATES = ['on', 'name-only', 'slash-only', 'off'] as const;

export type SkillOverrideState = (typeof SKILL_OVERRIDE_STATES)[number];

export type SkillOverrideScope = 'machine' | 'workspace';

/** The overrides of one scope, by skill slug (the name `/name` runs). */
export type SkillOverrides = Record<string, SkillOverrideState>;

/** How long a choice is kept for a skill that is not installed any more (it may come back). */
export const SKILL_OVERRIDE_KEEP_DAYS = 90;

/** A choice kept for a skill that is not installed now ("Switched off, not installed"). */
export interface SkillOverrideNotInstalled {
  name: string;
  scope: SkillOverrideScope;
  state: SkillOverrideState;
  /** The day (YYYY-MM-DD) it was first seen with no skill of its name. */
  missingSince: string;
}

/** Both scopes' choices, as Settings → Skills shows them. */
export interface SkillOverridesView {
  machine: SkillOverrides;
  workspace: SkillOverrides;
  notInstalled: SkillOverrideNotInstalled[];
}

export function isSkillOverrideState(value: unknown): value is SkillOverrideState {
  return typeof value === 'string' && (SKILL_OVERRIDE_STATES as readonly string[]).includes(value);
}

/** A stored value as overrides: every entry that is not a known state is left out. */
export function readSkillOverrides(raw: unknown): SkillOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const overrides: SkillOverrides = {};
  for (const [name, state] of Object.entries(raw as Record<string, unknown>)) {
    if (name.trim() !== '' && isSkillOverrideState(state)) overrides[name] = state;
  }
  return overrides;
}

const own = (overrides: Readonly<SkillOverrides> | undefined, name: string) =>
  overrides && Object.prototype.hasOwnProperty.call(overrides, name) ? overrides[name] : undefined;

/** The choice that holds for `name`: this workspace's, else this machine's, else On. */
export function effectiveSkillOverride(
  name: string,
  machine: Readonly<SkillOverrides> | undefined,
  workspace: Readonly<SkillOverrides> | undefined,
): SkillOverrideState {
  return own(workspace, name) ?? own(machine, name) ?? 'on';
}

/** A skill's choice and where it is kept: the workspace's when it has one there (it wins), else the machine's. */
export function skillOverrideOf(
  view: Pick<SkillOverridesView, 'machine' | 'workspace'> | undefined,
  name: string,
): { state: SkillOverrideState; scope: SkillOverrideScope } {
  if (!view) return { state: 'on', scope: 'machine' };
  const scope: SkillOverrideScope = own(view.workspace, name) !== undefined ? 'workspace' : 'machine';
  return { state: effectiveSkillOverride(name, view.machine, view.workspace), scope };
}

/** Whether the user can still run the skill (`/name`, a mention): every state but Off. */
export function isSkillRunnable(state: SkillOverrideState): boolean {
  return state !== 'off';
}

/** Whether the agent's skill list has the skill: On and Name only. */
export function isSkillListedForModel(state: SkillOverrideState): boolean {
  return state === 'on' || state === 'name-only';
}
