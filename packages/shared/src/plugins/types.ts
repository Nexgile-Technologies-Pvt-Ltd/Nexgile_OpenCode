/**
 * Plugin Types
 *
 * A plugin is a folder that bundles skills, sources (MCP servers and REST APIs),
 * slash commands and sub-agents, and can be activated by keyword.
 *
 * The layout follows Claude Code plugins, so a Claude Code plugin folder installs
 * as is, and accepts the Kiro Powers files (plugin.json / POWER.md + mcp.json):
 *
 * {workspace}/plugins/{name}/
 *   ├── .claude-plugin/plugin.json   - manifest (or plugin.json at the root)
 *   ├── POWER.md                     - optional Kiro-style instructions (frontmatter: name, description, keywords)
 *   ├── skills/{slug}/SKILL.md       - skills (same format as workspace skills)
 *   ├── commands/{name}.md           - slash commands, run as /{plugin}:{name}
 *   ├── agents/{name}.md             - sub-agents (frontmatter: name, description, tools, model)
 *   ├── .mcp.json                    - MCP servers (or mcp.json), Claude Code format
 *   └── sources/{slug}/config.json   - Nexgile sources (MCP or API), same format as workspace sources
 *
 * This file has no Node imports so the renderer can use the types.
 */

import type { SecurityScanReport } from '../security-scan/types.ts';

// ============================================================
// Manifest
// ============================================================

/** Plugin author, as in Claude Code's plugin.json */
export interface PluginAuthor {
  name: string;
  email?: string;
  url?: string;
}

/**
 * When a plugin's context is added to a turn.
 * - 'keyword': when the user's message contains one of the plugin's keywords (default)
 * - 'always': on every turn
 * - 'manual': only when one of its commands or skills is invoked explicitly
 */
export type PluginActivationMode = 'keyword' | 'always' | 'manual';

/** One MCP server entry from .mcp.json (Claude Code format) */
export interface PluginMcpServerEntry {
  /** stdio when command is set, otherwise http (or sse when type is 'sse') */
  type?: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  /** Nexgile extension: auth for remote servers (default 'none') */
  authType?: 'oauth' | 'bearer' | 'none';
}

/**
 * plugin.json manifest. Fields are a superset of Claude Code's manifest;
 * `keywords` doubles as the activation keywords (like Kiro Powers).
 */
export interface PluginManifest {
  /** Unique name: lowercase letters, digits and hyphens. Also the folder name and the command prefix. */
  name: string;
  /** Human-readable name (Kiro: displayName) */
  displayName?: string;
  version?: string;
  description?: string;
  author?: PluginAuthor;
  homepage?: string;
  repository?: string;
  license?: string;
  /** Keywords that activate the plugin when a message mentions them */
  keywords?: string[];
  /** Emoji or URL */
  icon?: string;
  /** Extra command files or folders, relative to the plugin root (Claude Code) */
  commands?: string[];
  /** Extra agent files or folders, relative to the plugin root (Claude Code) */
  agents?: string[];
  /** Extra skill folders, relative to the plugin root */
  skills?: string[];
  /** Path to an MCP config file, or the servers inline (Claude Code) */
  mcpServers?: string | Record<string, PluginMcpServerEntry>;
  /**
   * Hooks in Claude Code's shape (COW-01): the hooks object inline (`{ hooks: {...} }`
   * or the event map itself), or paths of hooks files. Without it, `hooks/hooks.json`.
   */
  hooks?: Record<string, unknown> | string[];
  /** Nexgile extension: default activation mode */
  activation?: PluginActivationMode;
}

// ============================================================
// Install state (persisted in {workspace}/plugins/.installed.json)
// ============================================================

/**
 * Where an installed plugin came from. `created` is a plugin the agent built in
 * the workspace; `git` covers GitHub URLs and any other Git remote (#63);
 * #64 (marketplaces) adds its own kind.
 */
export type PluginInstallSource =
  | { type: 'local'; path: string }
  | { type: 'created' }
  | { type: 'upload'; fileName: string }
  | {
      type: 'git';
      /** Clone URL (https, ssh or file) */
      url: string;
      /** Branch or tag; the remote's default branch when absent */
      ref?: string;
      /** Plugin folder inside the repository, when it is not the repository root */
      path?: string;
      /** Commit that was installed */
      commit?: string;
    }
  | {
      /** A plugin folder inside a marketplace repository (#64) */
      type: 'marketplace';
      /** Marketplace id */
      marketplace: string;
      /** Marketplace name when installed (shown after the marketplace is removed) */
      marketplaceName?: string;
      /** Marketplace repository or folder, for display */
      url?: string;
      /** The plugin's entry name in marketplace.json */
      plugin?: string;
      /** Plugin folder inside the marketplace */
      path?: string;
      /** Hash of that folder when installed: a different hash means an update */
      sourceHash?: string;
      /** Marketplace commit when installed */
      commit?: string;
    }
  /** Synced from Claude Code (#65): its plugin id and the folder Claude Code loads it from */
  | { type: 'claude-code'; id: string; path: string }
  /** From the list of an organisation (CTL-14): its files are the organisation's copy, never a folder of the workspace */
  | { type: 'organization'; id: string; organization: string };

/** What an organisation says about a plugin on its list (CTL-14): in every workspace, recommended there, or only allowed */
export type PluginStanding = 'everybody' | 'recommended' | 'allowed';

/** Why a plugin is not used although it is here (CTL-14), and who says so */
export interface PluginHeldBack {
  /**
   * - `none`: nobody uses plugins; `not_listed`: it is not on the list; `taken`: it came from the list, which does not have it any more; `forbidden`, `forbidden_marketplace`: it, or where it comes from, is forbidden
   * - `changed`: its files are not those that an administrator took over; `missing`: the organisation's copy is not here yet
   * - `set`: a set of rules of this chat; `unknown`: what the organisation says is not known yet
   */
  why: 'none' | 'not_listed' | 'taken' | 'forbidden' | 'forbidden_marketplace' | 'changed' | 'missing' | 'set' | 'unknown';
  by: string;
}

/** What an organisation lets a workspace use of plugins, and its list (CTL-14) */
export interface OrganizationPlugins {
  organization: string;
  /** `list`: only these. `all`: these, and others that are not forbidden. */
  which: 'all' | 'list' | 'none';
  /** The rules did not arrive yet. */
  unknown?: true;
  plugins: Array<{ name: string; description: string; version: string | null; standing: PluginStanding; isInstalled: boolean }>;
}

/** What a plugin has beside its own files when it is the organisation's (CTL-14) */
export interface ListedHere {
  id: string;
  standing: PluginStanding;
  organization: string;
  version: string | null;
  /** Counts the versions that the organisation has of it */
  number: number;
  /** It is there for everybody: nobody here switches it off or changes it */
  isGiven: boolean;
}

/** The catalog entry a plugin was installed from (#63) */
export interface PluginCatalogOrigin {
  registryId: string;
  entryId: string;
}

/** Result of the last update check of an installed plugin (#63) */
export interface PluginUpdateInfo {
  checkedAt: number;
  /** 'available': the source changed since install; 'unknown': the source cannot be checked */
  status: 'up-to-date' | 'available' | 'unknown' | 'error';
  /** What the source has now: a commit, or "changed" for a local folder */
  latest?: string;
  error?: string;
}

/** Update check of one installed plugin (#63) */
export interface PluginUpdateStatus extends PluginUpdateInfo {
  name: string;
  /** What is installed: a commit or a version */
  current?: string;
}

/** User customizations of an installed plugin (CW-28). They survive plugin updates. */
export interface PluginCustomization {
  /** Replaces the manifest keywords for activation */
  keywords?: string[];
  /** Replaces the manifest activation mode */
  activation?: PluginActivationMode;
  /** Skill slugs turned off */
  disabledSkills?: string[];
  /** Command names turned off */
  disabledCommands?: string[];
  /** Agent names turned off */
  disabledAgents?: string[];
}

/** A change to a customization: a value sets the field, null resets it to the plugin's default */
export type PluginCustomizationPatch = {
  [K in keyof PluginCustomization]?: PluginCustomization[K] | null;
};

/** Persisted state of one installed plugin */
export interface PluginInstallRecord {
  enabled: boolean;
  installedAt: number;
  updatedAt: number;
  source: PluginInstallSource;
  /** Manifest version at install time */
  version?: string;
  /** Hash of the plugin files at install time (detects local edits before an update) */
  contentHash?: string;
  /** Workspace source slugs this plugin created, keyed by the plugin's own source key */
  sourceSlugs?: Record<string, string>;
  /** Of a plugin that an organisation gives out (CTL-14): what its files said of each source when it was made, as a hash by the plugin's own source key */
  declaredSources?: Record<string, string>;
  customization?: PluginCustomization;
  /** Catalog entry it was installed from (#63) */
  catalog?: PluginCatalogOrigin;
  /** Last update check (#63) */
  update?: PluginUpdateInfo;
  /** Security scan of the installed files (#66) */
  scan?: SecurityScanReport;
  /** The user installed it although the scan had findings to review */
  scanAccepted?: boolean;
  /**
   * 'pending': registered by the agent with findings the user has not
   * reviewed yet; the plugin stays off until approved (#66)
   */
  review?: 'pending';
}

/** The whole state file */
export interface PluginStateFile {
  version: 1;
  plugins: Record<string, PluginInstallRecord>;
}

// ============================================================
// Loaded plugin
// ============================================================

export type PluginIssueSeverity = 'error' | 'warning';

/** A problem found while loading or validating a plugin */
export interface PluginIssue {
  severity: PluginIssueSeverity;
  /** File the issue is about, relative to the plugin root */
  file: string;
  message: string;
}

/** A skill a plugin provides */
export interface PluginSkillInfo {
  slug: string;
  name: string;
  description: string;
  /** Absolute path to SKILL.md */
  path: string;
  enabled: boolean;
  /** How to run it from the composer: `/{slug}` */
  invocationName: string;
}

/** A slash command a plugin provides (commands/{name}.md) */
export interface PluginCommandInfo {
  name: string;
  description?: string;
  /** e.g. "[issue-number]" */
  argumentHint?: string;
  /** Tools the command expects (frontmatter allowed-tools) */
  allowedTools?: string[];
  model?: string;
  /** Absolute path to the command file */
  path: string;
  enabled: boolean;
  /** How to run it from the composer: `/{plugin}:{name}` */
  invocationName: string;
}

/** A sub-agent a plugin provides (agents/{name}.md) */
export interface PluginAgentInfo {
  name: string;
  description: string;
  tools?: string[];
  model?: string;
  /** Absolute path to the agent file */
  path: string;
  enabled: boolean;
  /** Agent id given to the model: `{plugin}:{name}` */
  invocationName: string;
}

/** A source (MCP server or API) a plugin bundles */
export interface PluginSourceInfo {
  /** Key inside the plugin: the .mcp.json server name or the sources/ folder name */
  key: string;
  name: string;
  type: 'mcp' | 'api' | 'local';
  /** Where it is declared */
  origin: 'mcp.json' | 'sources';
  /** Workspace source slug once installed */
  workspaceSlug?: string;
  /** Whether the workspace source exists */
  installed: boolean;
}

/** A fully loaded plugin with its parts, state and validation issues */
export interface LoadedPlugin {
  /** Folder name, equal to manifest.name for valid plugins */
  name: string;
  manifest: PluginManifest;
  /** Absolute path to the plugin folder */
  path: string;
  /** Path of the manifest file used, relative to the plugin root (undefined when derived from the folder) */
  manifestFile?: string;
  enabled: boolean;
  /** Install record (absent for a plugin folder that was never registered) */
  install?: PluginInstallRecord;
  /** Effective activation after customization */
  activation: { mode: PluginActivationMode; keywords: string[] };
  /** POWER.md body (Kiro), added to the turn when the plugin activates */
  instructions?: string;
  skills: PluginSkillInfo[];
  commands: PluginCommandInfo[];
  agents: PluginAgentInfo[];
  sources: PluginSourceInfo[];
  /** How many hooks its hooks files hold (absent from a workspace of an older version) */
  hookCount?: number;
  /** True when the user changed keywords, activation or turned parts off */
  customized: boolean;
  issues: PluginIssue[];
  /** The rules of an organisation keep it from being used (CTL-14) */
  heldBack?: PluginHeldBack;
  /** It is the organisation's own copy (CTL-14) */
  listed?: ListedHere;
}

// ============================================================
// Install / validate results
// ============================================================

export interface PluginValidationResult {
  valid: boolean;
  name?: string;
  issues: PluginIssue[];
}

/**
 * Result of a pre-install scan. #66 plugs its security scanner in here
 * through InstallPluginOptions.scan.
 */
export interface PluginScanResult {
  /** false blocks the install */
  allowed: boolean;
  findings: PluginIssue[];
}

export interface PluginInstallResult {
  success: boolean;
  plugin?: LoadedPlugin;
  /** Validation or scan findings (warnings when it succeeded) */
  issues: PluginIssue[];
  error?: string;
  /** What was installed: a plugin, or a standalone skill (#66) */
  kind?: 'plugin' | 'skill';
  /** The installed skill, when the package was a standalone skill */
  skill?: { slug: string; name: string };
  /** Security scan of the package (#66) */
  scan?: SecurityScanReport;
  /**
   * The scan found issues: nothing was installed. Repeat the install with
   * `acceptScan: scan.contentHash` to install anyway.
   */
  needsReview?: boolean;
  /**
   * Critical findings and the organization does not allow installing anyway
   * (with needsReview, so the findings are still shown; acceptScan does not help)
   */
  blockedByPolicy?: boolean;
}

// ============================================================
// Slash invocations (#58 hand-off)
// ============================================================

/**
 * One thing the `/` menu can run.
 * - kind 'command': a plugin command, `/{plugin}:{command}`
 * - kind 'skill': a skill (plugin or not), `/{slug}`
 * - kind 'file': a command file (MSH-10), `/{name}`; listed even when not used, with the reason
 */
export interface SlashInvocation {
  kind: 'command' | 'skill' | 'file';
  /** Text after the slash, e.g. "github-tools:review" or "commit" */
  name: string;
  /** Display label */
  label: string;
  description?: string;
  argumentHint?: string;
  /** Plugin that provides it (always set for commands, set for plugin skills) */
  pluginName?: string;
  /** Skill slug (kind 'skill') */
  skillSlug?: string;
  /** The modes a skill is offered in (SKL-09); missing: Any mode */
  modeSlugs?: string[];
  /** A subfolder's skill (SKL-06): its folder, relative to the working folder (`apps/web`) */
  folder?: string;
  /** Absolute path to the command file or SKILL.md */
  path: string;
  /** Command files (kind 'file'): where it comes from and whether it is used */
  commandFile?: Omit<import('../slash-commands/commands.ts').CommandFileInfo, 'name' | 'path' | 'description' | 'argumentHint'>;
}

/** What `/name args` resolves to */
export type SlashInvocationResolution =
  | {
      kind: 'command';
      pluginName: string;
      commandName: string;
      /** The text after the command name */
      arguments: string;
      /** The command body with $ARGUMENTS / $1..$9 filled in: the prompt to send */
      prompt: string;
      /** Workspace sources the plugin bundles, to enable for the turn */
      sourceSlugs: string[];
      model?: string;
      allowedTools?: string[];
    }
  | {
      kind: 'skill';
      skillSlug: string;
      pluginName?: string;
      arguments: string;
      /** The message to send: `[skill:{slug}] {arguments}` */
      prompt: string;
    };

/** A plugin activated by keyword for one message */
export interface PluginKeywordMatch {
  pluginName: string;
  keyword: string;
}
