/**
 * What the skills policy keeps out of a folder's skill list (SKL-04, #181),
 * for the "Blocked by your organisation's skills policy" list of Settings →
 * Skills and the marketplace. Node-only.
 *
 * - `projectSkills`: with `allowProjectSkills: false`, every skill a trusted
 *   folder brings, in `.nexgile/skills` (the Coding Agent's folder, NAM-06)
 *   and `.agents/skills`.
 * - `forbidden`: every skill whose name matches `forbiddenSkills`, wherever it is.
 */

import { join } from 'path';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { getWorkspaceSkillsPath } from '../workspaces/storage.ts';
import {
  PROJECT_AGENT_SKILLS_DIR,
  globalSkillsDirs,
  isSkillForbiddenByPolicy,
  loadPluginSkills,
  loadSkillsFromDir,
  loadSkillsFromDirEntry,
  withModeSkillsDirs,
} from './storage.ts';
import { currentSkillsPolicyState } from './policy-state.ts';
import {
  evaluateSkillsPolicy,
  summarizeSkillsPolicy,
  type SkillsPolicyDecision,
  type SkillsPolicySummary,
} from './skills-policy.ts';
import type { LoadedSkill } from './types.ts';

/** The folders of a repository's own skills the policy can keep out */
export const POLICY_PROJECT_SKILL_DIRS = ['.nexgile/skills', PROJECT_AGENT_SKILLS_DIR] as const;

export interface PolicyBlockedOptions {
  workspaceRoot: string;
  projectRoot?: string;
  /** Tests: the global skills folder (else both global folders, NAM-06) */
  globalSkillsDir?: string;
}

export function listSkillsBlockedByPolicy(opts: PolicyBlockedOptions, policy: SkillsPolicyDecision): SkillsPolicySummary['blocked'] {
  const blocked: SkillsPolicySummary['blocked'] = [];
  const seen = new Set<string>();
  const add = (skill: LoadedSkill, reason: 'forbidden' | 'projectSkills') => {
    if (seen.has(skill.path)) return;
    seen.add(skill.path);
    blocked.push({ name: skill.metadata.name, path: skill.path, reason });
  };
  const project = opts.projectRoot && isFolderTrusted(opts.projectRoot)
    ? withModeSkillsDirs(POLICY_PROJECT_SKILL_DIRS.map(dir => join(opts.projectRoot!, dir))).flatMap(entry => loadSkillsFromDirEntry(entry, 'project'))
    : [];
  // A repository's skills first: "not loaded" says more than the name rule
  if (!policy.allowProjectSkills) for (const skill of project) add(skill, 'projectSkills');
  const everywhere = [
    ...loadPluginSkills(opts.workspaceRoot),
    ...withModeSkillsDirs(opts.globalSkillsDir ? [opts.globalSkillsDir] : globalSkillsDirs()).flatMap(entry => loadSkillsFromDirEntry(entry, 'global')),
    ...loadSkillsFromDir(getWorkspaceSkillsPath(opts.workspaceRoot), 'workspace'),
    ...project,
  ];
  for (const skill of everywhere) if (isSkillForbiddenByPolicy(skill, policy)) add(skill, 'forbidden');
  return blocked;
}

/** `requiredSkills` names (without wildcards) that no loaded skill has */
export function missingRequiredSkills(policy: { requiredSkills?: string[] }, loaded: readonly LoadedSkill[]): string[] {
  const names = new Set(loaded.flatMap(skill => [skill.metadata.name, skill.slug]));
  return (policy.requiredSkills ?? []).filter(name => !/[*?]/.test(name) && !names.has(name));
}

/** The summary the app shows, for one workspace and session folder */
export function buildSkillsPolicySummary(opts: PolicyBlockedOptions & { location?: string; loaded: readonly LoadedSkill[] }): SkillsPolicySummary {
  const state = currentSkillsPolicyState(opts.location);
  if (state.kind === 'none') return summarizeSkillsPolicy(state);
  const decision = evaluateSkillsPolicy(state);
  const required = state.kind === 'policy' ? state.policy : {};
  return summarizeSkillsPolicy(state, listSkillsBlockedByPolicy(opts, decision), missingRequiredSkills(required, opts.loaded));
}
