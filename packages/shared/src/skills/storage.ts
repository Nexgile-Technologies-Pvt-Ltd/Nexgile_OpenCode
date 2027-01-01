/**
 * Skills Storage
 *
 * CRUD operations for workspace skills.
 * Skills are stored in {workspace}/skills/{slug}/ directories.
 */

import {
  existsSync,
  readdirSync,
  rmSync,
  statSync,
} from '../utils/guarded-fs.ts';
import { homedir } from 'os';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { resolveConfigDir } from '../config/paths.ts';
import { basename, dirname, join } from 'path';
import matter from '@nexgile/session-tools-core/front-matter';
import type { LoadedSkill, SkillMetadata, SkillSource } from './types.ts';
import { frontMatterNamesModes, skillModeSlugsFromFrontMatter } from './mode-availability.ts';
import { normalizeModeSlug } from '../modes/builtin.ts';
import { getWorkspaceSkillsPath } from '../workspaces/storage.ts';
import { getEnabledPluginSkillRoots, pluginRulesState } from '../plugins/roots.ts';
import { recordSkillScan } from './scans.ts';
import { currentSkillsPolicy, skillsPolicyFingerprint } from './policy-state.ts';
import type { SkillsPolicyDecision } from './skills-policy.ts';
import { readSkillPaths } from './skill-paths.ts';
import { readSkillMcpServers } from './skill-mcp-claims.ts';
import { builtinSkillsDir, isBuiltinSkillUsable } from './builtin-skills.ts';
import { listOrgSkillFolders } from './org-skills.ts';
import { isFolderName } from '../utils/folder-name.ts';
import { isShellSwitchedOff } from './skill-shell.ts';
import { findNestedSkillFolders, listNestedSkillDirectories, nestedSkillName, type NestedSearchProblem } from './nested-skills.ts';
import {
  validateIconValue,
  findIconFile,
  downloadIcon,
  needsIconDownload,
  isIconUrl,
} from '../utils/icon.ts';
import { readProjectText } from '../agent/core/project-files.ts';

// ============================================================
// Agent Skills Paths (Issue #171)
// ============================================================

/** Global agent skills directory: ~/.agents/skills/ (read; new skills go to ~/.nexgile-opencode/skills, NAM-06) */
export const GLOBAL_AGENT_SKILLS_DIR = join(homedir(), '.agents', 'skills');

/** Project-level agent skills relative directory name (read; new skills go to .nexgile/skills, NAM-06) */
export const PROJECT_AGENT_SKILLS_DIR = '.agents/skills';

// Skill locations (NAM-06, SKL-10): the Coding Agent keeps skills in `~/.nexgile/skills` and a
// folder's `.nexgile/skills`. OpenCode reads a folder's `.nexgile/skills` and its own global
// `skills` under the config dir (`~/.nexgile-opencode/skills` since 2026-11; until then the
// default config dir was `~/.nexgile`, so the global folder was the Coding Agent's too), plus
// the `.agents` ones it used before; within a level the `.nexgile` skill wins a name. New skills
// (Settings, the marketplace, /create-skill, /import, /migrate-to-skills) are written there.

/** Folder-level Nexgile skills relative directory name: `<folder>/.nexgile/skills` */
export const PROJECT_NEXGILE_SKILLS_DIR = '.nexgile/skills';

/** Global Nexgile skills: `~/.nexgile-opencode/skills` (follows NEXGILE_CONFIG_DIR) */
export function globalNexgileSkillsDir(): string {
  return join(resolveConfigDir(), 'skills');
}

/** The global skill folders, lowest priority first: `~/.agents/skills`, then `~/.nexgile-opencode/skills` */
export function globalSkillsDirs(): string[] {
  return [GLOBAL_AGENT_SKILLS_DIR, globalNexgileSkillsDir()];
}

/** A folder's skill folders, lowest priority first: `.agents/skills`, then `.nexgile/skills` */
export function projectSkillsDirs(projectRoot: string): string[] {
  return [join(projectRoot, PROJECT_AGENT_SKILLS_DIR), join(projectRoot, PROJECT_NEXGILE_SKILLS_DIR)];
}

/** One skill folder, and the mode its skills are limited to when it is a `skills-<mode>` folder (SKL-09). */
export interface SkillsDirEntry {
  dir: string;
  mode?: string;
}

const MODE_SKILLS_DIR = /^skills-([A-Za-z0-9][\w-]*)$/;

/**
 * A mode's own skill folders beside a `skills` folder (SKL-09, as in the Coding Agent):
 * `<parent>/skills-<mode>`, sorted. Their skills are offered only in that mode (an old slug,
 * `skills-architect`, counts for the renamed mode).
 */
export function modeSkillsDirs(skillsDir: string): SkillsDirEntry[] {
  const parent = dirname(skillsDir);
  if (basename(skillsDir) !== 'skills' || !existsSync(parent)) return [];
  try {
    return readdirSync(parent, { withFileTypes: true })
      .filter(entry => entry.isDirectory() || entry.isSymbolicLink())
      .map(entry => MODE_SKILLS_DIR.exec(entry.name))
      .filter((match): match is RegExpExecArray => match !== null)
      .map(match => ({ dir: join(parent, match[0]), mode: match[1]! }))
      .sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
  } catch {
    return [];
  }
}

/** Each folder of `dirs`, then its `skills-<mode>` siblings (which win a name over it), lowest priority first. */
export function withModeSkillsDirs(dirs: readonly string[]): SkillsDirEntry[] {
  return dirs.flatMap(dir => [{ dir }, ...modeSkillsDirs(dir)]);
}

/**
 * A `skills-<mode>` folder's skill is limited to that mode, unless its front matter names its
 * modes itself (`modeSlugs: []` is Any mode), as in the Coding Agent: front matter, then folder.
 */
function withFolderMode(skill: LoadedSkill, mode: string | undefined): LoadedSkill {
  if (!mode || skill.metadata.modeSlugs) return skill;
  try {
    if (frontMatterNamesModes(readProjectText(join(skill.path, 'SKILL.md')))) return skill;
  } catch {
    // Unreadable now: the folder's mode
  }
  return { ...skill, metadata: { ...skill.metadata, modeSlugs: [normalizeModeSlug(mode)] } };
}

/** One skill of a folder, limited to the folder's mode when it is a `skills-<mode>` folder. */
function loadSkillFromDirEntry(entry: SkillsDirEntry, slug: string, source: SkillSource): LoadedSkill | null {
  const skill = loadSkillFromDir(entry.dir, slug, source);
  return skill ? withFolderMode(skill, entry.mode) : null;
}

/** The skills of one folder; a `skills-<mode>` folder's are limited to its mode (SKL-09). */
export function loadSkillsFromDirEntry(entry: SkillsDirEntry, source: SkillSource): LoadedSkill[] {
  const skills = loadSkillsFromDir(entry.dir, source);
  return entry.mode ? skills.map(skill => withFolderMode(skill, entry.mode)) : skills;
}

/** Whether a skill's folder is in a `skills-<mode>` folder (SKL-09). */
export function isInModeSkillsDir(skillPath: string): boolean {
  return MODE_SKILLS_DIR.test(basename(dirname(skillPath)));
}

/**
 * Normalize requiredSources frontmatter to a clean string array.
 * Accepts a single string or array of strings, trims whitespace, and deduplicates.
 */
function normalizeRequiredSources(value: unknown): string[] | undefined {
  const asArray = typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value
      : undefined;

  if (!asArray) return undefined;

  const normalized = Array.from(new Set(
    asArray
      .filter((entry): entry is string => typeof entry === 'string')
      .map(entry => entry.trim())
      .filter(Boolean)
  ));

  return normalized.length > 0 ? normalized : undefined;
}

/** `modeSlugs` for a skill limited to some modes (SKL-09), nothing for Any mode */
function modeSlugsField(data: Record<string, unknown>): { modeSlugs?: string[] } {
  const modeSlugs = skillModeSlugsFromFrontMatter(data);
  return modeSlugs ? { modeSlugs } : {};
}

/** `mcpServers`: the configured MCP servers front matter `mcp-servers` claims (MCP-11) */
function mcpServersField(data: Record<string, unknown>): { mcpServers?: string[] } {
  const names = readSkillMcpServers(data).names;
  return names ? { mcpServers: names } : {};
}

// ============================================================
// Parsing
// ============================================================

/**
 * Parse SKILL.md content and extract frontmatter + body
 */
function parseSkillFile(content: string): { metadata: SkillMetadata; body: string } | null {
  try {
    const parsed = matter(content);

    // Validate required fields (text only: Settings → Skills → Problems reports the rest, see problems.ts)
    if (!parsed.data.name || !parsed.data.description
      || typeof parsed.data.name !== 'string' || typeof parsed.data.description !== 'string') {
      return null;
    }

    // Validate and extract optional icon field
    // Only accepts emoji or URL - rejects inline SVG and relative paths
    const icon = validateIconValue(parsed.data.icon, 'Skills');
    // `paths` (SKL-06): a value that cannot be used is ignored (the skill is then listed for every file)
    const paths = readSkillPaths(parsed.data.paths).paths;

    return {
      metadata: {
        name: parsed.data.name as string,
        description: parsed.data.description as string,
        globs: parsed.data.globs as string[] | undefined,
        ...(paths ? { paths } : {}),
        alwaysAllow: parsed.data.alwaysAllow as string[] | undefined,
        icon,
        requiredSources: normalizeRequiredSources(parsed.data.requiredSources),
        ...(parsed.data['disable-model-invocation'] === true || parsed.data['disable-model-invocation'] === 'true'
          ? { disableModelInvocation: true }
          : {}),
        // `run-commands: false` (CLI-9): neither its commands nor its hooks run
        ...(parsed.data.hooks && typeof parsed.data.hooks === 'object' && !Array.isArray(parsed.data.hooks) && !isShellSwitchedOff(parsed.data)
          ? { hooks: parsed.data.hooks as Record<string, unknown> }
          : {}),
        ...modeSlugsField(parsed.data),
        ...mcpServersField(parsed.data),
      },
      body: parsed.content,
    };
  } catch {
    return null;
  }
}

// ============================================================
// Load Operations
// ============================================================

/**
 * Load a single skill from a directory
 * @param skillsDir - Absolute path to skills directory
 * @param slug - Skill directory name
 * @param source - Where this skill is loaded from
 */
function loadSkillFromDir(skillsDir: string, slug: string, source: SkillSource): LoadedSkill | null {
  const skillDir = join(skillsDir, slug);
  const skillFile = join(skillDir, 'SKILL.md');

  // Check directory exists
  if (!existsSync(skillDir) || !statSync(skillDir).isDirectory()) {
    return null;
  }

  // Check SKILL.md exists
  if (!existsSync(skillFile)) {
    return null;
  }

  // Read and parse SKILL.md
  let content: string;
  try {
    content = readProjectText(skillFile);
  } catch {
    return null;
  }

  const parsed = parseSkillFile(content);
  if (!parsed) {
    return null;
  }

  return {
    slug,
    metadata: parsed.metadata,
    content: parsed.body,
    iconPath: findIconFile(skillDir),
    path: skillDir,
    source,
  };
}

/**
 * Load all skills from a directory
 * @param skillsDir - Absolute path to skills directory
 * @param source - Where these skills are loaded from
 */
export function loadSkillsFromDir(skillsDir: string, source: SkillSource): LoadedSkill[] {
  if (!existsSync(skillsDir)) {
    return [];
  }

  const skills: LoadedSkill[] = [];

  try {
    const entries = readdirSync(skillsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const skill = loadSkillFromDir(skillsDir, entry.name, source);
      if (skill) {
        skills.push(skill);
      }
    }
  } catch {
    // Ignore errors reading skills directory
  }

  return skills;
}

/**
 * Load the skills of every enabled plugin (lowest priority tier).
 * The first plugin (by name) wins when two plugins ship the same slug.
 * A plugin skill also requires the plugin's own sources, so invoking it
 * enables them (same mechanism as requiredSources).
 */
export function loadPluginSkills(workspaceRoot: string): LoadedSkill[] {
  const bySlug = new Map<string, LoadedSkill>();
  for (const root of getEnabledPluginSkillRoots(workspaceRoot)) {
    for (const skill of loadSkillsFromDir(root.skillsDir, 'plugin')) {
      if (bySlug.has(skill.slug) || root.disabledSkills.includes(skill.slug)) continue;
      const requiredSources = Array.from(new Set([...(skill.metadata.requiredSources ?? []), ...root.sourceSlugs]));
      bySlug.set(skill.slug, {
        ...skill,
        pluginName: root.pluginName,
        metadata: { ...skill.metadata, requiredSources: requiredSources.length > 0 ? requiredSources : undefined },
      });
    }
  }
  return Array.from(bySlug.values());
}

/**
 * Load a single skill from a workspace
 * @param workspaceRoot - Absolute path to workspace root
 * @param slug - Skill directory name
 */
export function loadSkill(workspaceRoot: string, slug: string): LoadedSkill | null {
  const skillsDir = getWorkspaceSkillsPath(workspaceRoot);
  return loadSkillFromDir(skillsDir, slug, 'workspace');
}

/**
 * Load all skills from a workspace
 * @param workspaceRoot - Absolute path to workspace root
 */
export function loadWorkspaceSkills(workspaceRoot: string): LoadedSkill[] {
  const skillsDir = getWorkspaceSkillsPath(workspaceRoot);
  return loadSkillsFromDir(skillsDir, 'workspace');
}

/**
 * The skills Nexgile ships (SKL-06): source `builtin`, below every other skill of their name.
 * A built-in skill about a tool OpenCode does not offer is left out (`BUILTIN_SKILL_NEEDS_TOOL`).
 */
export function loadBuiltinSkills(): LoadedSkill[] {
  const dir = builtinSkillsDir();
  if (!dir) return [];
  return loadSkillsFromDir(dir, 'builtin').filter(skill => isBuiltinSkillUsable(skill.slug));
}

/**
 * Organisation skills (SKL-06): the copies synced from the organisation's repositories, in the
 * order the list gives (the first wins a name), each with the repository and commit it comes from.
 */
export function loadOrgSkills(): LoadedSkill[] {
  const skills: LoadedSkill[] = [];
  const seen = new Set<string>();
  try {
    for (const folder of listOrgSkillFolders().folders) {
      for (const skill of loadSkillsFromDir(folder.dir, 'org')) {
        if (seen.has(skill.slug)) continue;
        seen.add(skill.slug);
        skills.push({ ...skill, org: folder.org });
      }
    }
  } catch {
    // Organisation skills that cannot be read are none
  }
  return skills;
}

/** A folder's subfolder skills, with the problems the search found (SKL-06). */
export interface NestedSkillsLoad {
  skills: LoadedSkill[];
  problems: NestedSearchProblem[];
}

const nestedCache = new Map<string, { load: NestedSkillsLoad; ts: number }>();

/**
 * The skills a folder's subfolders keep (`apps/web/.nexgile/skills/<name>`), called
 * `<scope>:<name>` (SKL-06). Only from a trusted folder whose skills the policy allows. They are
 * not in `loadAllSkills`: the agent is offered one when it works on a file under its subfolder
 * (skill-paths.ts). Within a subfolder `.nexgile/skills` wins a name over `.agents/skills`.
 * Cached as `loadAllSkills` is.
 */
export function loadNestedSkills(projectRoot: string | undefined): NestedSkillsLoad {
  const none: NestedSkillsLoad = { skills: [], problems: [] };
  if (!projectRoot || !isFolderTrusted(projectRoot)) return none;
  const policy = currentSkillsPolicy();
  if (!policy.allowProjectSkills) return none;
  const cacheKey = `${projectRoot}::${skillsPolicyFingerprint()}`;
  const cached = nestedCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SKILLS_CACHE_TTL) return cached.load;

  const search = findNestedSkillFolders(projectRoot);
  const problems: NestedSearchProblem[] = [...search.problems];
  const byName = new Map<string, LoadedSkill>();
  for (const folder of search.folders) {
    for (const entry of listNestedSkillDirectories(projectRoot, folder.dir)) {
      if (!entry.inside) {
        problems.push({ code: 'outside-workspace', dir: entry.skillDir, relativeDir: `${folder.relativeFolder}/${entry.name}` });
        continue;
      }
      const name = nestedSkillName(folder.scope, entry.name);
      // Folders come by subfolder, then by precedence: the first of a name wins
      if (byName.has(name)) continue;
      const skill = loadSkillFromDir(folder.dir, entry.name, 'project');
      if (!skill || isSkillForbiddenByPolicy(skill, policy)) continue;
      byName.set(name, { ...skill, slug: name, nested: { folder: folder.relativeFolder, scope: folder.scope } });
    }
  }
  const load = { skills: [...byName.values()], problems };
  nestedCache.set(cacheKey, { load, ts: Date.now() });
  return load;
}

// ── Skills cache ────────────────────────────────────────────────────────
// loadAllSkills reads from up to 3 directories on every call (~100ms).
// The result rarely changes during a session, so we cache it per
// (workspaceRoot, projectRoot) pair with a 5-minute safety TTL.

const skillsCache = new Map<string, { skills: LoadedSkill[]; ts: number }>();

/** Whether the skills policy (SKL-04) keeps a skill out by its name or folder name */
export function isSkillForbiddenByPolicy(skill: Pick<LoadedSkill, 'slug' | 'metadata'>, policy: SkillsPolicyDecision = currentSkillsPolicy()): boolean {
  return policy.isForbidden(skill.metadata.name) || policy.isForbidden(skill.slug);
}
const SKILLS_CACHE_TTL = 5 * 60_000; // 5 minutes

/** Invalidate the skills cache (call on working dir change or skill file events). */
export function invalidateSkillsCache(): void {
  skillsCache.clear();
  nestedCache.clear();
}

/** The person's own skill among those that an organisation's of the same name hides */
function ownCopyOf(hidden: LoadedSkill | undefined): LoadedSkill['ownCopy'] {
  if (!hidden) return undefined;
  const { source, path } = hidden;
  return source === 'global' || source === 'workspace' || source === 'project' ? { source, path } : hidden.ownCopy;
}

/**
 * Load all skills from all sources (built-in, plugins, global, workspace, project, organisation)
 * Skills with the same slug are overridden by higher-priority sources.
 * Priority: builtin (lowest) < plugin < global < workspace < project < org (highest).
 * Subfolders' skills are not here: see loadNestedSkills.
 *
 * Results are cached per (workspaceRoot, projectRoot) pair. Call
 * invalidateSkillsCache() on working directory changes or skill file events.
 *
 * @param workspaceRoot - Absolute path to workspace root
 * @param projectRoot - Optional project root (working directory) for project-level skills
 */
export function loadAllSkills(workspaceRoot: string, projectRoot?: string): LoadedSkill[] {
  // Project skills load only from a trusted folder (issue #15, KR-130).
  if (projectRoot && !isFolderTrusted(projectRoot)) projectRoot = undefined;
  // The skills policy (SKL-04): no project skills, forbidden names. A changed policy is a new list.
  const policy = currentSkillsPolicy();
  if (projectRoot && !policy.allowProjectSkills) projectRoot = undefined;
  const cacheKey = `all::${workspaceRoot}::${projectRoot ?? ''}::${skillsPolicyFingerprint()}::${pluginRulesState(workspaceRoot)}`;
  const now = Date.now();
  const cached = skillsCache.get(cacheKey);
  if (cached && now - cached.ts < SKILLS_CACHE_TTL) {
    return cached.skills;
  }

  const skillsBySlug = new Map<string, LoadedSkill>();

  // Built-in skills (lowest priority, SKL-06): shipped with Nexgile, read only
  for (const skill of loadBuiltinSkills()) {
    skillsBySlug.set(skill.slug, skill);
  }

  // 0. Plugin skills: {workspace}/plugins/{name}/skills/
  for (const skill of loadPluginSkills(workspaceRoot)) {
    skillsBySlug.set(skill.slug, skill);
  }

  // 1. Global skills: ~/.agents/skills/, then ~/.nexgile-opencode/skills/ (wins a name)
  //    …each followed by its `skills-<mode>` folders (SKL-09)
  for (const entry of withModeSkillsDirs(globalSkillsDirs())) {
    for (const skill of loadSkillsFromDirEntry(entry, 'global')) {
      skillsBySlug.set(skill.slug, skill);
    }
  }

  // 2. Workspace skills (medium priority)
  for (const skill of loadWorkspaceSkills(workspaceRoot)) {
    skillsBySlug.set(skill.slug, skill);
  }

  // 3. Project skills: {projectRoot}/.agents/skills/, then {projectRoot}/.nexgile/skills/ (wins a name)
  if (projectRoot) {
    for (const entry of withModeSkillsDirs(projectSkillsDirs(projectRoot))) {
      for (const skill of loadSkillsFromDirEntry(entry, 'project')) {
        skillsBySlug.set(skill.slug, skill);
      }
    }
  }

  // 4. Organisation skills (highest priority, SKL-06): the first repository listed wins a name
  for (const skill of [...loadOrgSkills()].reverse()) {
    const ownCopy = ownCopyOf(skillsBySlug.get(skill.slug));
    skillsBySlug.set(skill.slug, ownCopy ? { ...skill, ownCopy } : skill);
  }

  const result = Array.from(skillsBySlug.values()).filter(skill => !isSkillForbiddenByPolicy(skill, policy));
  skillsCache.set(cacheKey, { skills: result, ts: now });
  return result;
}

/**
 * The folder of a person's own skill, also while an organisation's of the same name hides it: a new version of a
 * skill of the Skills Library is published from there.
 */
export function ownSkillFolder(workspaceRoot: string, slug: string, source: NonNullable<LoadedSkill['ownCopy']>['source'], projectRoot?: string): string | undefined {
  const skill = loadAllSkills(workspaceRoot, projectRoot).find(s => s.slug === slug);
  return skill?.source === source ? skill.path : skill?.ownCopy?.source === source ? skill.ownCopy.path : undefined;
}

/**
 * Load a single skill by slug from all sources (project > workspace > global).
 * Unlike loadAllSkills(), this only reads the specific slug directory — O(1) not O(N).
 *
 * @param workspaceRoot - Absolute path to workspace root
 * @param slug - Skill slug to load
 * @param projectRoot - Optional project root for project-level skills
 */
export function loadSkillBySlug(workspaceRoot: string, slug: string, projectRoot?: string): LoadedSkill | null {
  const policy = currentSkillsPolicy();
  const allowed = (skill: LoadedSkill | null) => (skill && !isSkillForbiddenByPolicy(skill, policy) ? skill : null);
  // A subfolder's skill (SKL-06) is named `scope:name`: only loadNestedSkills knows it
  if (slug.includes(':')) return loadNestedSkills(projectRoot).skills.find(skill => skill.slug === slug) ?? null;
  // Highest priority: an organisation repository's (SKL-06)
  const orgSkill = loadOrgSkills().find(skill => skill.slug === slug);
  if (orgSkill) return allowed(orgSkill);

  // Then project-level (only from a trusted folder, issue #15; not when the skills policy says no, SKL-04)
  if (projectRoot && policy.allowProjectSkills && isFolderTrusted(projectRoot)) {
    for (const entry of withModeSkillsDirs(projectSkillsDirs(projectRoot)).reverse()) {
      const skill = loadSkillFromDirEntry(entry, slug, 'project');
      if (skill) return allowed(skill);
    }
  }

  // Medium priority: workspace
  const workspaceSkill = loadSkillFromDir(getWorkspaceSkillsPath(workspaceRoot), slug, 'workspace');
  if (workspaceSkill) return allowed(workspaceSkill);

  // Low priority: global
  for (const entry of withModeSkillsDirs(globalSkillsDirs()).reverse()) {
    const globalSkill = loadSkillFromDirEntry(entry, slug, 'global');
    if (globalSkill) return allowed(globalSkill);
  }

  // Then enabled plugins
  const pluginSkill = loadPluginSkills(workspaceRoot).find(skill => skill.slug === slug);
  if (pluginSkill) return allowed(pluginSkill);

  // Lowest priority: the skills Nexgile ships (SKL-06)
  return allowed(loadBuiltinSkills().find(skill => skill.slug === slug) ?? null);
}

/**
 * Get icon path for a skill
 * @param workspaceRoot - Absolute path to workspace root
 * @param slug - Skill directory name
 */
export function getSkillIconPath(workspaceRoot: string, slug: string): string | null {
  const skillsDir = getWorkspaceSkillsPath(workspaceRoot);
  const skillDir = join(skillsDir, slug);

  if (!existsSync(skillDir)) {
    return null;
  }

  return findIconFile(skillDir) || null;
}

// ============================================================
// Delete Operations
// ============================================================

/**
 * Delete a skill from a workspace
 * @param workspaceRoot - Absolute path to workspace root
 * @param slug - Skill directory name
 */
export function deleteSkill(workspaceRoot: string, slug: string): boolean {
  if (!isFolderName(slug)) return false;
  const skillsDir = getWorkspaceSkillsPath(workspaceRoot);
  const skillDir = join(skillsDir, slug);

  if (!existsSync(skillDir)) {
    return false;
  }

  try {
    rmSync(skillDir, { recursive: true });
    recordSkillScan(workspaceRoot, slug, undefined);
    return true;
  } catch {
    return false;
  }
}

// ============================================================
// Utility Functions
// ============================================================

/**
 * Check if a skill exists in a workspace
 * @param workspaceRoot - Absolute path to workspace root
 * @param slug - Skill directory name
 */
export function skillExists(workspaceRoot: string, slug: string): boolean {
  const skillsDir = getWorkspaceSkillsPath(workspaceRoot);
  const skillDir = join(skillsDir, slug);
  const skillFile = join(skillDir, 'SKILL.md');

  return existsSync(skillDir) && existsSync(skillFile);
}

/**
 * List skill slugs in a workspace
 * @param workspaceRoot - Absolute path to workspace root
 */
export function listSkillSlugs(workspaceRoot: string): string[] {
  const skillsDir = getWorkspaceSkillsPath(workspaceRoot);

  if (!existsSync(skillsDir)) {
    return [];
  }

  try {
    return readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => {
        if (!entry.isDirectory()) return false;
        const skillFile = join(skillsDir, entry.name, 'SKILL.md');
        return existsSync(skillFile);
      })
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

// ============================================================
// Icon Download (uses shared utilities)
// ============================================================

/**
 * Download an icon from a URL and save it to the skill directory.
 * Returns the path to the downloaded icon, or null on failure.
 */
export async function downloadSkillIcon(
  skillDir: string,
  iconUrl: string
): Promise<string | null> {
  return downloadIcon(skillDir, iconUrl, 'Skills');
}

/**
 * Check if a skill needs its icon downloaded.
 * Returns true if metadata has a URL icon and no local icon file exists.
 */
export function skillNeedsIconDownload(skill: LoadedSkill): boolean {
  return needsIconDownload(skill.metadata.icon, skill.iconPath);
}

// Re-export icon utilities for convenience
export { isIconUrl } from '../utils/icon.ts';
