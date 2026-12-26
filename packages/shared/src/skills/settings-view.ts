/**
 * What Settings → Skills shows (SKL-05), as the server sends it: each skill with its choice,
 * where the choice is kept, how the agent's list has it, and its uses on this machine; the
 * choices kept for skills that are not installed; the skill list size and its counts line; and
 * the skill folders that did not load.
 *
 * Pure types: safe to import from the renderer.
 */

import type { SkillMcpSummary } from './skill-mcp-types.ts';
import type { SkillOverrideScope, SkillOverrideState, SkillOverridesView } from './overrides.ts';
import type { SkillListSummary } from './skill-list.ts';
import type { OrgSkillsState } from './org-skills-types.ts';
import type { SkillNestedOrigin, SkillOrgOrigin, SkillSource } from './types.ts';

/** Why a SKILL.md did not load, or what is wrong with one that did. Each is a translated message. */
export type SkillProblemReason =
  | 'emptyFile'
  | 'noFrontMatter'
  | 'invalidYaml'
  | 'invalidYamlNoLine'
  | 'missingName'
  | 'nameNotText'
  | 'missingDescription'
  | 'descriptionNotText'
  | 'unreadable'
  | 'isFolder'
  | 'hiddenBy'
  /** An organisation skill of the same name is used instead (SKL-06) */
  | 'hiddenByOrg'
  | 'nestedTooDeep'
  | 'nestedOutside'
  | 'nestedScope'
  | 'nestedSearchLimit';

export interface SkillProblem {
  /** The skill's folder name (its slug). */
  name: string;
  /** The skill's folder. */
  folder: string;
  /** Its SKILL.md: what Open file opens. */
  file: string;
  source: SkillSource;
  /** `error`: not loaded. `warning`: loaded, or not used for another reason. */
  severity: 'error' | 'warning';
  reason: SkillProblemReason;
  /** The 1-based line of the file the problem is on, when known. */
  line?: number;
  /** Values for the reason's message (`message`, `winnerFolder`); `repository` for a skill of an organisation's repository. */
  details?: Record<string, string>;
}

/** How the agent's skill list has a skill. */
export type SkillListPlacement = 'full' | 'name-only' | 'not-listed' | 'not-in-list';

export interface SkillSettingsRow {
  /** The folder name: what `/name` runs. */
  slug: string;
  /** The display name from its SKILL.md. */
  name: string;
  description: string;
  source: SkillSource;
  pluginName?: string;
  folder: string;
  file: string;
  iconPath?: string;
  /** `paths` globs: offered only for matching files (SKL-06). */
  paths?: string[];
  /** A subfolder's skill (SKL-06). */
  nested?: SkillNestedOrigin;
  /** An organisation repository's skill (SKL-06). */
  org?: SkillOrgOrigin;
  /** The modes it is offered in (SKL-09); missing: Any mode. */
  modes?: string[];
  /** The MCP servers its mcp.json brings, and whether one runs (MCP-11). */
  mcp?: SkillMcpSummary;
  state: SkillOverrideState;
  /** Where its choice is kept (the workspace's wins). */
  scope: SkillOverrideScope;
  /** Off for the session's project (PRJ-08) is not shown here: Settings is not about one project. */
  placement: SkillListPlacement;
  /** Uses in the last `usageWindowDays` days. */
  usesInWindow: number;
  /** Uses kept (the last 90 days), for Most used / Least used. */
  count: number;
  lastUsed?: string;
  /** Runnable and not used in `usageWindowDays` days. */
  unused: boolean;
  /** Its folder is not here for `usageWindowDays` days yet, so "not used in 30 days" would say too much. */
  addedLately?: boolean;
}

/** A built-in skill another skill of its name replaces (SKL-06): shown as Replaced. */
export interface ReplacedBuiltinSkill {
  slug: string;
  name: string;
  description: string;
  file: string;
  paths?: string[];
  /** Where the skill used instead comes from. */
  replacedBy: SkillSource;
}

export interface SkillsSettingsView {
  /** The skills that load (built-in ones included when no other skill has their name), and the folder's subfolder skills. */
  skills: SkillSettingsRow[];
  /** Built-in skills another skill of the same name replaces (SKL-06). */
  builtinReplaced: ReplacedBuiltinSkill[];
  /** Organisation skills repositories (SKL-06). */
  org: OrgSkillsState;
  overrides: SkillOverridesView;
  /** The "Skill list size" setting (`null`: automatic) and the list it gives. */
  listSize: { setting: number | null; summary: SkillListSummary };
  problems: SkillProblem[];
  usageWindowDays: number;
  /** "Run commands in skills and commands" (SKL-07): the setting, and whether the skills policy allows it */
  shellCommands?: { enabled: boolean; policyAllows: boolean };
  /** Suggest skills from my work (SKL-08): on unless the person turned it off. */
  suggestions?: { enabled: boolean };
}

export type SkillUsageSort = 'name' | 'most-used' | 'least-used';

/** The rows in the chosen order: by name, or by uses in the window (ties by name). */
export function sortSkillRows<T extends Pick<SkillSettingsRow, 'slug' | 'usesInWindow' | 'count'>>(rows: readonly T[], sort: SkillUsageSort): T[] {
  const byName = (a: T, b: T) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  const sorted = [...rows];
  if (sort === 'name') return sorted.sort(byName);
  const sign = sort === 'most-used' ? -1 : 1;
  return sorted.sort((a, b) => sign * (a.usesInWindow - b.usesInWindow) || sign * (a.count - b.count) || byName(a, b));
}

/** The skills "Set unused to Name only" changes: On, and not used in the window. */
export function unusedSkillsToNameOnly<T extends Pick<SkillSettingsRow, 'slug' | 'state' | 'unused'>>(rows: readonly T[]): string[] {
  return [...new Set(rows.filter(row => row.unused && row.state === 'on').map(row => row.slug))];
}

/** A skill name a person may create: lowercase letters, digits and single hyphens, at most 64. */
export const SKILL_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1024;

export type SkillCreateLocation = 'workspace' | 'global' | 'project';

/** Why a new skill's name or description cannot be used, as a translation key's last part, or null. */
export function validateNewSkill(name: string, description: string): 'nameRequired' | 'nameTooLong' | 'nameInvalid' | 'descriptionRequired' | 'descriptionTooLong' | null {
  const trimmed = name.trim();
  if (!trimmed) return 'nameRequired';
  if (trimmed.length > SKILL_NAME_MAX) return 'nameTooLong';
  if (!SKILL_NAME_PATTERN.test(trimmed)) return 'nameInvalid';
  const desc = description.trim();
  if (!desc) return 'descriptionRequired';
  if (desc.length > SKILL_DESCRIPTION_MAX) return 'descriptionTooLong';
  return null;
}

/** The SKILL.md "Write it myself" creates: the name and description, and a body to fill in. */
export function skillStubContent(name: string, description: string): string {
  const yamlText = (value: string) => JSON.stringify(value.trim().replace(/\s+/g, ' '));
  return `---\nname: ${yamlText(name)}\ndescription: ${yamlText(description)}\n---\n\n# ${name.trim()}\n\nWrite the skill's instructions here: when to use it, the steps to follow, and the files or commands it needs.\n`;
}
