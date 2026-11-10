/**
 * The skill list as one workspace and folder have it (SKL-05): the skills that load there, less
 * the ones switched off for the session's project, Slash only (or `disable-model-invocation: true`)
 * or Off, with Name only skills
 * marked, fitted to the "Skill list size". The agent sends it with messages (base-agent.ts),
 * and Settings → Skills shows its counts line from the same function, so the two agree.
 */

import { join } from 'path';
import { getSkillListBudget } from '../config/storage/preferences.ts';
import { isSkillListedForModel, type SkillOverrideState } from './overrides.ts';
import { skillOverrideResolver } from './override-store.ts';
import {
  countSkillList,
  fitSkillList,
  resolveSkillListBudget,
  type SkillGuidanceEntry,
  type SkillListSummary,
} from './skill-list.ts';
import { loadAllSkills } from './storage.ts';
import type { LoadedSkill } from './types.ts';
import { readSkillUsage, skillUseCounts, type SkillUsage } from './usage.ts';

export interface SkillListInput {
  workspaceRoot: string;
  /** The session's folder (project skills load from a trusted one). */
  projectRoot?: string;
  /** The project's per-skill switch (PRJ-08). */
  isSkillAllowed?: (slug: string) => boolean;
  /** The model's context window in tokens, for the automatic budget. */
  contextWindow?: number;
  /** The "Skill list size": a number, `null` for automatic, or left out to read the setting. */
  budget?: number | null;
  /** The usage the budget orders by; left out to read this machine's. */
  usage?: SkillUsage;
  /** The skills that load; left out to load them. */
  skills?: LoadedSkill[];
}

export interface BuiltSkillList {
  /** The listed skills, in slug order, as `fitSkillList` left them. */
  entries: SkillGuidanceEntry[];
  summary: SkillListSummary;
  /** Every SKILL.md that loads for the session, by path, with its skill's slug (to count reads as uses). */
  skillFiles: Map<string, string>;
  /** The choice that holds for each skill. */
  stateOf: (slug: string) => SkillOverrideState;
}

export function buildSkillList(input: SkillListInput): BuiltSkillList {
  const skills = (input.skills ?? loadAllSkills(input.workspaceRoot, input.projectRoot))
    .filter(skill => input.isSkillAllowed?.(skill.slug) ?? true)
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const stateOf = skillOverrideResolver(input.workspaceRoot);
  const skillFiles = new Map<string, string>();
  const entries: SkillGuidanceEntry[] = [];
  for (const skill of skills) {
    const state = stateOf(skill.slug);
    if (state === 'off') continue;
    const path = join(skill.path, 'SKILL.md');
    skillFiles.set(path, skill.slug);
    // Slash only, by the user's choice or by the skill's own `disable-model-invocation: true`
    if (!isSkillListedForModel(state) || skill.metadata.disableModelInvocation) continue;
    entries.push({
      name: skill.slug,
      description: skill.metadata.description,
      path,
      ...(state === 'name-only' ? { nameOnly: true as const } : {}),
    });
  }
  const budget = resolveSkillListBudget(input.budget === undefined ? getSkillListBudget() : input.budget, input.contextWindow);
  const fitted = fitSkillList(entries, skillUseCounts(input.usage ?? readSkillUsage()), budget);
  return { entries: fitted, summary: { ...countSkillList(fitted), budget }, skillFiles, stateOf };
}
