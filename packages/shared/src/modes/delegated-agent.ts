/**
 * What a mode's agent settings do to a sub-task that runs in it (Coding Agent G6 and #363):
 *
 * - `model:` names the profile (LLM connection) the sub-task runs on, or `inherit` keeps the
 *   delegating chat's; after the workspace's "same profile for every mode" lock and before the
 *   mode's remembered profile (`core/config/agentModel.ts`).
 * - `effort:` is the reasoning effort of its requests (`core/delegation/agentEffort.ts`).
 * - `maxTurns:` caps its model requests in one run; at the cap it stops and hands back a partial
 *   result (`core/delegation/turnCap.ts`).
 * - `skills:` are loaded into its system prompt whole, as a PRELOADED SKILLS section
 *   (`core/prompts/sections/preloaded-skills.ts`).
 *
 * Only a sub-task: the person's own chat runs on its own profile and effort. Pure: no Node.
 */

import type { ThinkingLevel } from '../agent/thinking-levels.ts';
import { INHERIT_MODEL, type ModeConfig, type ModeEffort } from './types.ts';

// ============================================================
// model:
// ============================================================

/** A profile as `model:` is matched against it. */
export interface ModeModelProfile {
  slug: string;
  name: string;
}

/**
 * What a mode's `model:` asks of a sub-task in that mode (Coding Agent `resolveModeModel`):
 * `none` (no `model:`; the mode's remembered profile applies), `profile` (a configured profile by
 * that name, used in place of the remembered one), `inherit` (the delegating chat's profile),
 * `not-found` (no profile has that name; the remembered profile applies). A folder's mode is only
 * ever loaded from a trusted folder in this app, so the agent's `untrusted` case never arises.
 */
export type ModeModelResolution =
  | { kind: 'none' }
  | { kind: 'profile'; requested: string; name: string; slug: string }
  | { kind: 'inherit'; requested: string }
  | { kind: 'not-found'; requested: string };

/** `mode.model` against the configured profiles, by name (the agent's key), else by slug. */
export function resolveModeModel(mode: Pick<ModeConfig, 'model'> | undefined, profiles: readonly ModeModelProfile[]): ModeModelResolution {
  const requested = mode?.model?.trim();
  if (!requested) return { kind: 'none' };
  if (requested === INHERIT_MODEL) return { kind: 'inherit', requested };
  const profile = profiles.find(candidate => candidate.name === requested) ?? profiles.find(candidate => candidate.slug === requested);
  if (!profile) return { kind: 'not-found', requested };
  return { kind: 'profile', requested, name: profile.name, slug: profile.slug };
}

/** The one warning a `model:` that is not honoured logs (Coding Agent `modeModelWarning`, this app's settings page). */
export function modeModelWarning(slug: string, resolution: ModeModelResolution): string | undefined {
  if (resolution.kind !== 'not-found') return undefined;
  return `[modes] The mode "${slug}" asks for the provider profile "${resolution.requested}" (model:), and no profile has that name; using the mode's usual profile instead. model: takes the name of a profile from Settings → AI, or "inherit".`;
}

// ============================================================
// effort:
// ============================================================

/** The thinking level a sub-task's requests use for its mode's `effort:` (the levels are the same names). */
export function thinkingLevelForEffort(effort: ModeEffort | undefined): ThinkingLevel | undefined {
  return effort;
}

// ============================================================
// maxTurns:
// ============================================================

/** Whether a run that has made `turns` requests may make another (Coding Agent `mayTakeTurn`). */
export function mayTakeTurn(turns: number, maxTurns: number | undefined): boolean {
  return maxTurns === undefined || turns < maxTurns;
}

/** The longest stretch of the sub-agent's own words passed on, from its end. */
export const PARTIAL_TEXT_LIMIT = 4000;

/**
 * The partial result a sub-agent at its turn limit hands its parent: what happened, its last
 * words (where its work stood), and how to go on (Coding Agent `partialResultAtTurnCap`, verbatim).
 */
export function partialResultAtTurnCap(params: {
  maxTurns: number;
  childTaskId: string;
  lastText?: string;
  /** Whether the parent can continue this sub-agent with `message_task`. */
  canMessage?: boolean;
}): string {
  const { maxTurns, childTaskId, canMessage = false } = params;
  const text = params.lastText?.trim();
  const words =
    text && text.length > 0
      ? text.length > PARTIAL_TEXT_LIMIT
        ? `…${text.slice(text.length - PARTIAL_TEXT_LIMIT)}`
        : text
      : '(It had written nothing yet.)';
  const goOn = canMessage
    ? `To let it finish with everything it has done so far, call message_task with task_id "${childTaskId}" and say what to do next; or do the rest yourself.`
    : 'Start a new sub-task for the rest, or do it yourself.';

  return `PARTIAL RESULT: this sub-agent reached its turn limit (maxTurns: ${maxTurns}) before it reported, and was stopped. Its work is not finished.

Its last words:
${words}

${goOn}`;
}

/** What a tool call of a sub-task already at its turn limit is answered (the run is ending). */
export const TURN_CAP_TOOL_REFUSAL =
  'This sub-task reached its turn limit (maxTurns) and is being stopped: no more tools run. Its parent gets what it has done so far.';

// ============================================================
// skills:
// ============================================================

/** A skill named in a sub-agent's mode `skills:`; without `instructions` it was not loaded. */
export interface PreloadedSkill {
  name: string;
  description?: string;
  instructions?: string;
  /** Switched off in Settings → Skills */
  switchedOff?: boolean;
}

/**
 * The PRELOADED SKILLS section: the skills a sub-agent's mode lists in `skills:`, whole, so it
 * starts with them rather than having to find and load each one (Coding Agent
 * `getPreloadedSkillsSection`, verbatim). "" without preloaded skills.
 */
export function getPreloadedSkillsSection(skills: readonly PreloadedSkill[] | undefined): string {
  if (!skills?.length) return '';

  const found = skills.filter(skill => skill.instructions !== undefined);
  const missing = skills.filter(skill => skill.instructions === undefined && !skill.switchedOff).map(skill => skill.name);
  const off = skills.filter(skill => skill.instructions === undefined && skill.switchedOff).map(skill => skill.name);

  const blocks = found.map((skill) => {
    const description = skill.description ? `\nDescription: ${skill.description}` : '';
    return `Skill: ${skill.name}${description}\n\n${skill.instructions}`;
  });
  const intro =
    found.length > 0
      ? 'The agent definition you run under loads these skills for you. Follow them where they apply; there is no need to load them again with the skill tool.'
      : missing.length > 0
        ? 'The agent definition you run under names skills to load for you, and none of them is installed.'
        : 'The agent definition you run under names skills to load for you, and none of them is loaded.';
  const notFound =
    missing.length > 0
      ? `\n\nNot installed, so not loaded: ${missing.join(', ')}. Do not try to load ${missing.length === 1 ? 'it' : 'them'} with the skill tool.`
      : '';
  const switchedOff =
    off.length > 0
      ? `\n\nSwitched off in Settings → Skills, so not loaded: ${off.join(', ')}. Do not try to load ${off.length === 1 ? 'it' : 'them'} with the skill tool.`
      : '';

  return `====

PRELOADED SKILLS

${intro}${notFound}${switchedOff}${blocks.length > 0 ? `\n\n${blocks.join('\n\n----\n\n')}` : ''}`;
}
