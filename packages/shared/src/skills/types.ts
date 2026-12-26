/**
 * Skills Types
 *
 * Type definitions for workspace skills.
 * Skills are specialized instructions that extend Claude's capabilities.
 */

/**
 * Skill metadata from SKILL.md YAML frontmatter
 */
export interface SkillMetadata {
  /** Display name for the skill */
  name: string;
  /** Brief description shown in skill list */
  description: string;
  /** Older skills' name for file patterns. Read and shown nowhere: `paths` is what counts. */
  globs?: string[];
  /**
   * `paths` (SKL-06): globs of the files the skill applies to, relative to the folder. Such a
   * skill is left out of the agent's skill list until it works on a matching file.
   */
  paths?: string[];
  /** Tools the skill would like to run without asking. Shown on its page only: a skill gives itself no permission. */
  alwaysAllow?: string[];
  /**
   * Optional icon - emoji or URL only.
   * - Emoji: rendered directly in UI (e.g., "🔧")
   * - URL: auto-downloaded to icon.{ext} file
   * Note: Relative paths and inline SVG are NOT supported.
   */
  icon?: string;
  /** Optional source slugs to auto-enable when this skill is invoked */
  requiredSources?: string[];
  /**
   * Hooks in Claude Code's shape (an object keyed by event), registered for
   * the session once the skill is used (MSH-16, hooks/skill-hooks.ts).
   */
  hooks?: Record<string, unknown>;
  /**
   * `disable-model-invocation: true` (Claude Code's key, also written by `/migrate-to-skills`):
   * the skill is kept out of the agent's skill list, as Slash only; `/name` still runs it.
   */
  disableModelInvocation?: boolean;
  /**
   * The modes the skill is offered in (SKL-09: front matter `modeSlugs`, `modes` or `mode`).
   * Missing means Any mode. See mode-availability.ts.
   */
  modeSlugs?: string[];
  /**
   * Configured MCP servers (sources, by slug) the skill claims, from front matter `mcp-servers`
   * (MCP-11): their tools are offered only to a session that loaded the skill.
   */
  mcpServers?: string[];
}

/**
 * Source of a loaded skill ('plugin': bundled in an installed plugin, see plugins/types.ts;
 * 'builtin': shipped with Nexgile, below every other; 'org': an organisation skills repository,
 * above every other, SKL-06)
 */
export type SkillSource = 'global' | 'workspace' | 'project' | 'plugin' | 'builtin' | 'org';

/** Where an organisation skill comes from (SKL-06): its repository and the commit in use. */
export interface SkillOrgOrigin {
  /** The entry's id (a hash of URL, ref and folder). */
  id: string;
  /** The repository URL, without credentials. */
  repository: string;
  ref: string;
  sha: string;
  /** When the commit was last synced (ms since the epoch). */
  syncedAt: number;
  /** A skill of an organisation's Skills Library (SAG-03): `sha` is the library list's revision. */
  library?: { orgId: string; orgName: string };
}

/** A subfolder's skill (SKL-06): `apps/web/.nexgile/skills/<name>`, called `<scope>:<name>`. */
export interface SkillNestedOrigin {
  /** The subfolder, relative to the folder, `/`-separated (`apps/web`). */
  folder: string;
  /** Its skills' scope (`apps-web`). */
  scope: string;
}

/**
 * Plugin name for project-level and global skills.
 *
 * The SDK derives plugin names from `path.basename()` of the registered plugin
 * directory. Both `{project}/.agents/` and `~/.agents/` share the basename
 * `.agents`, so skills from either tier resolve to `.agents:skillSlug`.
 */
export const AGENTS_PLUGIN_NAME = '.agents';

/**
 * A loaded skill with parsed content
 */
export interface LoadedSkill {
  /** Directory name (slug) */
  slug: string;
  /** Parsed metadata from YAML frontmatter */
  metadata: SkillMetadata;
  /** Full SKILL.md content (without frontmatter) */
  content: string;
  /** Absolute path to icon file if exists */
  iconPath?: string;
  /** Absolute path to skill directory */
  path: string;
  /** Where this skill was loaded from */
  source: SkillSource;
  /** Plugin that provides this skill (source 'plugin' only) */
  pluginName?: string;
  /** The organisation repository it comes from (source 'org' only) */
  org?: SkillOrgOrigin;
  /** Your own skill of the same name, which the organisation's hides (source 'org' only): its next version is published from there */
  ownCopy?: { source: 'global' | 'workspace' | 'project'; path: string };
  /** A subfolder's skill: offered only for files under its folder */
  nested?: SkillNestedOrigin;
  /**
   * Settings → Skills' choice for it (SKL-05), set by the server on the skills it sends the app
   * (`annotateSkillOverrides`). Missing means On. Off skills are not offered in the composer.
   */
  overrideState?: import('./overrides.ts').SkillOverrideState;
}
