/**
 * Skills Storage
 *
 * CRUD operations for workspace skills.
 * Skills are stored in {workspace}/skills/{slug}/ directories.
 */

import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'fs';
import { homedir } from 'os';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { resolveConfigDir } from '../config/paths.ts';
import { join } from 'path';
import matter from 'gray-matter';
import type { LoadedSkill, SkillMetadata, SkillSource } from './types.ts';
import { getWorkspaceSkillsPath } from '../workspaces/storage.ts';
import { getEnabledPluginSkillRoots } from '../plugins/roots.ts';
import { recordSkillScan } from './scans.ts';
import { currentSkillsPolicy, skillsPolicyFingerprint } from './policy-state.ts';
import type { SkillsPolicyDecision } from './skills-policy.ts';
import {
  validateIconValue,
  findIconFile,
  downloadIcon,
  needsIconDownload,
  isIconUrl,
} from '../utils/icon.ts';

// ============================================================
// Agent Skills Paths (Issue #171)
// ============================================================

/** Global agent skills directory: ~/.agents/skills/ (read; new skills go to ~/.nexgile/skills, NAM-06) */
export const GLOBAL_AGENT_SKILLS_DIR = join(homedir(), '.agents', 'skills');

/** Project-level agent skills relative directory name (read; new skills go to .nexgile/skills, NAM-06) */
export const PROJECT_AGENT_SKILLS_DIR = '.agents/skills';

// Skill locations (NAM-06, SKL-10): the Coding Agent keeps skills in `~/.nexgile/skills` and a
// folder's `.nexgile/skills`. OpenCode reads those and the `.agents` ones it used before; within a
// level the `.nexgile` skill wins a name. New skills (Settings, the marketplace, /create-skill,
// /import, /migrate-to-skills) are written to the `.nexgile` locations.

/** Folder-level Nexgile skills relative directory name: `<folder>/.nexgile/skills` */
export const PROJECT_NEXGILE_SKILLS_DIR = '.nexgile/skills';

/** Global Nexgile skills: `~/.nexgile/skills` (follows NEXGILE_CONFIG_DIR) */
export function globalNexgileSkillsDir(): string {
  return join(resolveConfigDir(), 'skills');
}

/** The global skill folders, lowest priority first: `~/.agents/skills`, then `~/.nexgile/skills` */
export function globalSkillsDirs(): string[] {
  return [GLOBAL_AGENT_SKILLS_DIR, globalNexgileSkillsDir()];
}

/** A folder's skill folders, lowest priority first: `.agents/skills`, then `.nexgile/skills` */
export function projectSkillsDirs(projectRoot: string): string[] {
  return [join(projectRoot, PROJECT_AGENT_SKILLS_DIR), join(projectRoot, PROJECT_NEXGILE_SKILLS_DIR)];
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

    return {
      metadata: {
        name: parsed.data.name as string,
        description: parsed.data.description as string,
        globs: parsed.data.globs as string[] | undefined,
        alwaysAllow: parsed.data.alwaysAllow as string[] | undefined,
        icon,
        requiredSources: normalizeRequiredSources(parsed.data.requiredSources),
        ...(parsed.data['disable-model-invocation'] === true || parsed.data['disable-model-invocation'] === 'true'
          ? { disableModelInvocation: true }
          : {}),
        ...(parsed.data.hooks && typeof parsed.data.hooks === 'object' && !Array.isArray(parsed.data.hooks)
          ? { hooks: parsed.data.hooks as Record<string, unknown> }
          : {}),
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
    content = readFileSync(skillFile, 'utf-8');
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
}

/**
 * Load all skills from all sources (plugins, global, workspace, project)
 * Skills with the same slug are overridden by higher-priority sources.
 * Priority: plugin (lowest) < global < workspace < project (highest)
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
  const cacheKey = `${workspaceRoot}::${projectRoot ?? ''}::${skillsPolicyFingerprint()}`;
  const now = Date.now();
  const cached = skillsCache.get(cacheKey);
  if (cached && now - cached.ts < SKILLS_CACHE_TTL) {
    return cached.skills;
  }

  const skillsBySlug = new Map<string, LoadedSkill>();

  // 0. Plugin skills (lowest priority): {workspace}/plugins/{name}/skills/
  for (const skill of loadPluginSkills(workspaceRoot)) {
    skillsBySlug.set(skill.slug, skill);
  }

  // 1. Global skills: ~/.agents/skills/, then ~/.nexgile/skills/ (wins a name)
  for (const dir of globalSkillsDirs()) {
    for (const skill of loadSkillsFromDir(dir, 'global')) {
      skillsBySlug.set(skill.slug, skill);
    }
  }

  // 2. Workspace skills (medium priority)
  for (const skill of loadWorkspaceSkills(workspaceRoot)) {
    skillsBySlug.set(skill.slug, skill);
  }

  // 3. Project skills (highest priority): {projectRoot}/.agents/skills/, then {projectRoot}/.nexgile/skills/ (wins a name)
  if (projectRoot) {
    for (const dir of projectSkillsDirs(projectRoot)) {
      for (const skill of loadSkillsFromDir(dir, 'project')) {
        skillsBySlug.set(skill.slug, skill);
      }
    }
  }

  const result = Array.from(skillsBySlug.values()).filter(skill => !isSkillForbiddenByPolicy(skill, policy));
  skillsCache.set(cacheKey, { skills: result, ts: now });
  return result;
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
  // Highest priority: project-level (only from a trusted folder, issue #15; not when the skills policy says no, SKL-04)
  if (projectRoot && policy.allowProjectSkills && isFolderTrusted(projectRoot)) {
    for (const dir of [...projectSkillsDirs(projectRoot)].reverse()) {
      const skill = loadSkillFromDir(dir, slug, 'project');
      if (skill) return allowed(skill);
    }
  }

  // Medium priority: workspace
  const workspaceSkill = loadSkillFromDir(getWorkspaceSkillsPath(workspaceRoot), slug, 'workspace');
  if (workspaceSkill) return allowed(workspaceSkill);

  // Low priority: global
  for (const dir of [...globalSkillsDirs()].reverse()) {
    const globalSkill = loadSkillFromDir(dir, slug, 'global');
    if (globalSkill) return allowed(globalSkill);
  }

  // Lowest priority: enabled plugins
  return allowed(loadPluginSkills(workspaceRoot).find(skill => skill.slug === slug) ?? null);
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
