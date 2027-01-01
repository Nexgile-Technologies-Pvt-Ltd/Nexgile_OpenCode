/**
 * Settings → Skills' data (SKL-05), built on the server: see settings-view.ts for its shape.
 * The counts line comes from `buildSkillList`, the same function the agent's list comes from.
 */

import { currentSkillsPolicy } from './policy-state.ts';
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from '../utils/guarded-fs.ts';
import { join } from 'path';
import { getSkillListBudget, getSkillShellEnabled, getSkillSuggestionsEnabled } from '../config/storage/preferences.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { getWorkspaceSkillsPath } from '../workspaces/storage.ts';
import { skillOverrideOf, isSkillRunnable } from './overrides.ts';
import { getSkillOverridesView } from './override-store.ts';
import { findSkillProblems } from './problems.ts';
import { summarizeSkillMcp } from './skill-mcp.ts';
import { loadAllSources } from '../sources/storage.ts';
import {
  skillStubContent,
  validateNewSkill,
  type SkillCreateLocation,
  type SkillListPlacement,
  type SkillsSettingsView,
} from './settings-view.ts';
import { buildSkillList } from './skill-list-builder.ts';
import { PROJECT_NEXGILE_SKILLS_DIR, globalNexgileSkillsDir, invalidateSkillsCache, isInModeSkillsDir, isSkillForbiddenByPolicy, loadAllSkills, loadBuiltinSkills, loadNestedSkills } from './storage.ts';
import { getOrgSkillsState } from './org-skills.ts';
import { NESTED_SCOPE_MAX_LENGTH, NESTED_SKILLS_MAX_DEPTH, type NestedSearchProblem } from './nested-skills.ts';
import type { ReplacedBuiltinSkill, SkillProblem } from './settings-view.ts';
import { recordSkillScan } from './scans.ts';
import { SKILL_UNUSED_DAYS, dayBefore, localDay, readSkillUsage, skillUsesInWindow } from './usage.ts';
import type { SkillSource } from './types.ts';
import { setSkillModesInFrontMatter } from './mode-availability.ts';
import { mustNotLeadOut, readProjectText } from '../agent/core/project-files.ts';

export interface SkillsSettingsInput {
  workspaceRoot: string;
  /** The open folder, for its project skills (trusted folders only). */
  projectRoot?: string;
  /** The context window of the model the counts line assumes, for the automatic size. */
  contextWindow?: number;
  now?: Date;
}

/** Whether a skill's SKILL.md came to this machine less than the window of the "not used" badge ago. */
function addedLately(folder: string, today: string): boolean {
  try {
    const { birthtimeMs, mtimeMs } = statSync(join(folder, 'SKILL.md'));
    return localDay(new Date(birthtimeMs || mtimeMs)) > dayBefore(today, SKILL_UNUSED_DAYS);
  } catch {
    return false;
  }
}

export function buildSkillsSettingsView(input: SkillsSettingsInput): SkillsSettingsView {
  const today = localDay(input.now);
  // Settings shows the folders as they are now, not the agent's five-minute cache
  invalidateSkillsCache();
  const loaded = loadAllSkills(input.workspaceRoot, input.projectRoot);
  const nested = loadNestedSkills(input.projectRoot);
  const skills = [...loaded, ...nested.skills];
  const overrides = getSkillOverridesView(input.workspaceRoot, new Set(skills.map(skill => skill.slug)), input.now);
  const usage = readSkillUsage();
  const setting = getSkillListBudget();
  const list = buildSkillList({ workspaceRoot: input.workspaceRoot, projectRoot: input.projectRoot, contextWindow: input.contextWindow, budget: setting, usage, skills: loaded, nested: nested.skills });
  // Built-in skills another skill of their name replaces (SKL-06)
  const winnerOf = new Map(loaded.map(skill => [skill.slug, skill.source]));
  const policy = currentSkillsPolicy();
  const builtinReplaced: ReplacedBuiltinSkill[] = loadBuiltinSkills()
    .filter(skill => !isSkillForbiddenByPolicy(skill, policy) && winnerOf.has(skill.slug) && winnerOf.get(skill.slug) !== 'builtin')
    .map(skill => ({
      slug: skill.slug,
      name: skill.metadata.name,
      description: skill.metadata.description,
      file: join(skill.path, 'SKILL.md'),
      ...(skill.metadata.paths ? { paths: skill.metadata.paths } : {}),
      replacedBy: winnerOf.get(skill.slug)!,
    }))
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const placementOf = new Map<string, SkillListPlacement>(list.entries.map(entry => [
    entry.name,
    entry.nameOnly || entry.listing === 'name-only' ? 'name-only' : entry.listing === 'not-listed' ? 'not-listed' : 'full',
  ]));

  const configured = configuredMcpServers(input.workspaceRoot);
  const rows = skills
    .map(skill => {
      const { state, scope } = skillOverrideOf(overrides, skill.slug);
      const use = usage[skill.slug];
      const usesInWindow = skillUsesInWindow(use, today, SKILL_UNUSED_DAYS);
      return {
        slug: skill.slug,
        name: skill.metadata.name,
        description: skill.metadata.description,
        source: skill.source,
        ...(skill.pluginName ? { pluginName: skill.pluginName } : {}),
        folder: skill.path,
        file: join(skill.path, 'SKILL.md'),
        ...(skill.iconPath ? { iconPath: skill.iconPath } : {}),
        ...(skill.metadata.paths ? { paths: skill.metadata.paths } : {}),
        ...(skill.nested ? { nested: skill.nested } : {}),
        ...(skill.org ? { org: skill.org } : {}),
        ...(skill.metadata.modeSlugs ? { modes: skill.metadata.modeSlugs } : {}),
        ...mcpOf(skill.path, skill.metadata.mcpServers, configured),
        state,
        scope,
        placement: placementOf.get(skill.slug) ?? 'not-in-list',
        usesInWindow,
        count: use?.count ?? 0,
        ...(use?.lastUsed ? { lastUsed: use.lastUsed } : {}),
        unused: isSkillRunnable(state) && usesInWindow === 0,
        ...(!use && addedLately(skill.path, today) ? { addedLately: true } : {}),
      };
    })
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  return {
    skills: rows,
    builtinReplaced,
    org: getOrgSkillsState(),
    overrides,
    listSize: { setting, summary: list.summary },
    problems: [...findSkillProblems(input.workspaceRoot, input.projectRoot), ...nested.problems.map(nestedProblem)],
    usageWindowDays: SKILL_UNUSED_DAYS,
    shellCommands: { enabled: getSkillShellEnabled(), policyAllows: currentSkillsPolicy().allowSkillShell },
    suggestions: { enabled: getSkillSuggestionsEnabled() },
  };
}

/** A subfolder skills folder that is not read (SKL-06), as Settings → Skills → Problems shows it. */
function nestedProblem(problem: NestedSearchProblem): SkillProblem {
  if (problem.code === 'nested-search-limit') {
    return { name: '', folder: '', file: '', source: 'project', severity: 'warning', reason: 'nestedSearchLimit', details: { count: String(problem.visited) } };
  }
  const reason = problem.code === 'nested-too-deep' ? 'nestedTooDeep' : problem.code === 'outside-workspace' ? 'nestedOutside' : 'nestedScope';
  const max = String(problem.code === 'nested-too-deep' ? NESTED_SKILLS_MAX_DEPTH : NESTED_SCOPE_MAX_LENGTH);
  return { name: problem.relativeDir, folder: problem.dir, file: problem.dir, source: 'project', severity: 'warning', reason, details: { max } };
}

/** The folder skills of a location are kept in, or null when it has none (no trusted folder). */
export function skillLocationDir(location: SkillCreateLocation, workspaceRoot: string, projectRoot?: string): string | null {
  // New skills go to the Coding Agent's layout (NAM-06): <config dir>/skills (~/.nexgile-opencode/skills), <folder>/.nexgile/skills
  if (location === 'global') return globalNexgileSkillsDir();
  if (location === 'workspace') return getWorkspaceSkillsPath(workspaceRoot);
  if (!projectRoot || !isFolderTrusted(projectRoot)) return null;
  return join(projectRoot, PROJECT_NEXGILE_SKILLS_DIR);
}

/**
 * "Write it myself": a new skill folder with a stub SKILL.md holding the name and description.
 * Returns the SKILL.md. Throws with a message for a bad name or description, a skill that
 * already exists there, or a location that is not available.
 */
export function createSkillStub(input: {
  name: string;
  description: string;
  location: SkillCreateLocation;
  workspaceRoot: string;
  projectRoot?: string;
}): string {
  const problem = validateNewSkill(input.name, input.description);
  if (problem) throw new Error(problem);
  // The skills policy (SKL-04): a forbidden name is never created; a policy that cannot be read creates nothing
  const policy = currentSkillsPolicy();
  if (policy.failedClosed) throw new Error('policyFailedClosed');
  if (policy.isForbidden(input.name.trim())) throw new Error('forbiddenByPolicy');
  const dir = skillLocationDir(input.location, input.workspaceRoot, input.projectRoot);
  if (!dir) throw new Error('noProjectFolder');
  const name = input.name.trim();
  const folder = join(dir, name);
  if (existsSync(folder)) throw new Error('alreadyExists');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'SKILL.md');
  writeFileSync(file, skillStubContent(name, input.description), { encoding: 'utf-8', flag: 'wx' });
  invalidateSkillsCache();
  return file;
}

/** Delete a skill folder of any location (Settings → Skills → Delete). Plugin skills belong to their plugin. */
export function deleteSkillAt(input: { slug: string; source: SkillSource; workspaceRoot: string; projectRoot?: string }): boolean {
  // Plugin, built-in and organisation skills belong to their plugin, Nexgile and the repository (SKL-06)
  if (input.source === 'plugin' || input.source === 'builtin' || input.source === 'org') return false;
  if (!/^[^/\\]+$/.test(input.slug) || input.slug === '.' || input.slug === '..') return false;
  const dir = skillLocationDir(input.source, input.workspaceRoot, input.projectRoot);
  if (!dir) return false;
  const folder = join(dir, input.slug);
  if (!existsSync(join(folder, 'SKILL.md'))) return false;
  rmSync(folder, { recursive: true });
  if (input.source === 'workspace') recordSkillScan(input.workspaceRoot, input.slug, undefined);
  invalidateSkillsCache();
  return true;
}

/**
 * Mode availability (SKL-09): set the modes a skill is offered in (none: Any mode) in its SKILL.md.
 * A plugin's skill belongs to its plugin, and a built-in or organisation skill is read only (SKL-06):
 * neither is changed. Returns false when the skill is not found where `source` says.
 */
export function updateSkillModes(input: { slug: string; source: SkillSource; workspaceRoot: string; projectRoot?: string; modeSlugs?: readonly string[] }): boolean {
  if (input.source === 'plugin' || input.source === 'builtin' || input.source === 'org') return false;
  invalidateSkillsCache();
  const skill = loadAllSkills(input.workspaceRoot, input.projectRoot).find(s => s.slug === input.slug && s.source === input.source);
  if (!skill) return false;
  const file = join(skill.path, 'SKILL.md');
  // A `skills-<mode>` folder's skill (SKL-09) says Any mode in its front matter, over its folder
  const next = setSkillModesInFrontMatter(readProjectText(file), input.modeSlugs, { explicitAnyMode: isInModeSkillsDir(skill.path) });
  if (next === null) return false;
  mustNotLeadOut(file);
  writeFileSync(file, next, 'utf-8');
  invalidateSkillsCache();
  return true;
}

/** A skill's MCP servers line (MCP-11), when its folder has an mcp.json. */
function mcpOf(folder: string, claims: string[] | undefined, configured: () => Set<string>): { mcp?: ReturnType<typeof summarizeSkillMcp> } {
  try {
    const own = summarizeSkillMcp(folder);
    // `mcp-servers` (MCP-11): the configured servers it claims, and which are not configured
    const policyOff = !currentSkillsPolicy().allowSkillMcp;
    const existing = claims?.length ? claims.map(name => ({ name, configured: configured().has(name) })) : undefined;
    if (!own && !existing) return {};
    return { mcp: { ...(own ?? { servers: [], state: policyOff ? 'policyOff' : 'idle' }), ...(existing ? { existing } : {}) } };
  } catch {
    return {};
  }
}

/** The workspace's configured MCP servers, by slug, read once when first needed. */
function configuredMcpServers(workspaceRoot: string): () => Set<string> {
  let slugs: Set<string> | undefined;
  return () => {
    if (!slugs) {
      try {
        slugs = new Set(loadAllSources(workspaceRoot).filter(source => source.config.type === 'mcp').map(source => source.config.slug));
      } catch {
        slugs = new Set();
      }
    }
    return slugs;
  };
}
