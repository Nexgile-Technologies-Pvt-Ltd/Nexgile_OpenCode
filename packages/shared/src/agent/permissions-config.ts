/**
 * Safe Mode Configuration
 *
 * Allows customization of Safe Mode rules per workspace and per source.
 * Users can create permissions.json files to extend the default rules.
 *
 * File locations:
 * - Workspace: ~/.nexgile-opencode/workspaces/{slug}/permissions.json
 * - Per-source: ~/.nexgile-opencode/workspaces/{slug}/sources/{sourceSlug}/permissions.json
 *
 * Rules are additive - custom configs extend the defaults (more permissive).
 */

import { existsSync, mkdirSync, readFileSync } from '../utils/guarded-fs.ts';
import { fieldsBeforeCut, noteBrokenFile, noteUnreadFile, noteWholeFile } from '../utils/broken-files.ts';
import { resolveConfigDir } from '../config/paths.ts';
import { basename, join } from 'path';
import { debug } from '../utils/debug.ts';
import type { CommandShell } from './command-shell.ts';
import { isPlainMcpVerb } from './mcp-tool-names.ts';
import { readJsonFileSync, safeJsonParse, saveFileSync, stripBom } from '../utils/files.ts';
import { CONFIG_DIR } from '../config/paths.ts';
import { getBundledAssetsDir } from '../utils/paths.ts';
import { getSourcePath } from '../sources/storage.ts';
import { isValidPermissionsFile } from '../config/validators.ts';
import { FEATURE_FLAGS } from '../feature-flags.ts';
import {
  SAFE_MODE_CONFIG,
  PermissionsConfigSchema,
  type ApiEndpointRule,
  type PermissionsConfigFile,
  type CompiledApiEndpointRule,
  type CompiledBashPattern,
  type CompiledBlockedCommandHint,
  type BlockedCommandHintRule,
  type PermissionPaths,
  type PermissionPreset,
  type PermissionRule,
  type PermissionRuleCapability,
} from './mode-types.ts';
import {
  blockedToolsToRules,
  compilePermissionRule,
  compilePresetRules,
  samePermissionRule,
  type CompiledPermissionRule,
  type PermissionRuleOrigin,
} from './core/permission-rules.ts';

// ============================================================
// App-level Permissions Directory
// ============================================================

// Track if permissions have been initialized this session (prevents re-init on hot reload)
let permissionsInitialized = false;

/**
 * Get the app-level permissions directory.
 * Default permissions are stored at <CONFIG_DIR>/permissions/
 * Resolves the directory on every call so tests can override via NEXGILE_CONFIG_DIR.
 */
export function getAppPermissionsDir(): string {
  return join(resolveConfigDir(), 'permissions');
}

/**
 * Sync bundled default permissions to disk on launch.
 * Handles migrations when bundled version is newer:
 * - If file doesn't exist → copy from bundle
 * - If file exists but is invalid/corrupt → copy from bundle (auto-heal)
 * - If file exists and bundled is newer → merge new patterns, update version
 * - If file exists and same/older version → no-op (preserve user changes)
 *
 * User customizations in workspace/source permissions.json files
 * are never touched by this function.
 */
export function ensureDefaultPermissions(): void {
  // Skip if already initialized this session (prevents re-init on hot reload)
  if (permissionsInitialized) {
    return;
  }
  permissionsInitialized = true;

  const permissionsDir = getAppPermissionsDir();

  // Create permissions directory if it doesn't exist
  if (!existsSync(permissionsDir)) {
    mkdirSync(permissionsDir, { recursive: true });
  }

  // Resolve bundled permissions directory via shared asset resolver
  const bundledPermissionsDir = getBundledAssetsDir('permissions');
  if (!bundledPermissionsDir) {
    return;
  }

  const destPath = join(permissionsDir, 'default.json');
  const srcPath = join(bundledPermissionsDir, 'default.json');

  if (!existsSync(srcPath)) {
    return;
  }

  // New install or corrupt file - copy fresh from bundle
  if (!existsSync(destPath) || !isValidPermissionsFile(destPath)) {
    try {
      if (existsSync(destPath)) noteBrokenFile(destPath);
      saveFileSync(destPath, readFileSync(srcPath, 'utf-8'));
      debug('[Permissions] Installed default.json');
    } catch (error) {
      debug('[Permissions] Error installing default.json:', error);
    }
    return;
  }

  // Check if migration needed (bundled version > installed version)
  try {
    const installedContent = readFileSync(destPath, 'utf-8');
    const bundledContent = readFileSync(srcPath, 'utf-8');

    const installed = safeJsonParse(installedContent) as PermissionsConfigFile;
    const bundled = safeJsonParse(bundledContent) as PermissionsConfigFile;

    const installedVersion = installed.version || '2000-01-01';
    const bundledVersion = bundled.version || '2000-01-01';

    if (bundledVersion > installedVersion) {
      const merged = migratePermissions(installed, bundled);
      saveFileSync(destPath, JSON.stringify(merged, null, 2));
      debug('[Permissions] Migrated from', installedVersion, 'to', bundledVersion);
    } else {
      debug('[Permissions] Already up to date:', installedVersion);
    }
  } catch (error) {
    debug('[Permissions] Migration error:', error);
  }
}

/**
 * Read-only rules for the upstream `craft-agent` CLI, which the app no longer ships. Earlier
 * versions installed them into default.json, where Settings listed them (QA 2026-11-10 item 16).
 */
function isRemovedUpstreamCliPattern(pattern: string): boolean {
  return pattern.startsWith('^craft-agent\\s');
}

/**
 * Merge new patterns from bundled config into existing installed config.
 * Preserves user customizations, adds new patterns, updates version, and drops the bundled rules
 * for the removed upstream CLI.
 */
export function migratePermissions(
  installed: PermissionsConfigFile,
  bundled: PermissionsConfigFile
): PermissionsConfigFile {
  // Get existing pattern strings for deduplication
  const getPatternString = (p: string | { pattern: string }): string =>
    typeof p === 'string' ? p : p.pattern;

  const existingBashPatterns = new Set(
    (installed.allowedBashPatterns || []).map(getPatternString)
  );
  const existingMcpPatterns = new Set(
    (installed.allowedMcpPatterns || []).map(getPatternString)
  );

  // Find new patterns not already in installed
  const newBashPatterns = (bundled.allowedBashPatterns || []).filter(
    p => !existingBashPatterns.has(getPatternString(p))
  );
  const newMcpPatterns = (bundled.allowedMcpPatterns || []).filter(
    p => !existingMcpPatterns.has(getPatternString(p))
  );

  // Merge blocked command hints (dedupe by command + whenNotMatching + reason)
  const installedHints = installed.blockedCommandHints || [];
  const installedHintKeys = new Set(
    installedHints.map(h => `${h.command}::${h.whenNotMatching || ''}::${h.reason}`)
  );
  const newBlockedCommandHints = (bundled.blockedCommandHints || []).filter(
    h => !installedHintKeys.has(`${h.command}::${h.whenNotMatching || ''}::${h.reason}`)
  );

  debug('[Permissions] Adding', newBashPatterns.length, 'new bash patterns');
  debug('[Permissions] Adding', newMcpPatterns.length, 'new MCP patterns');
  debug('[Permissions] Adding', newBlockedCommandHints.length, 'new blocked command hints');

  return {
    ...installed,
    version: bundled.version,
    allowedBashPatterns: [
      ...(installed.allowedBashPatterns || []).filter(p => !isRemovedUpstreamCliPattern(getPatternString(p))),
      ...newBashPatterns,
    ],
    allowedMcpPatterns: [
      ...(installed.allowedMcpPatterns || []),
      ...newMcpPatterns,
    ],
    blockedCommandHints: [
      ...installedHints,
      ...newBlockedCommandHints,
    ],
  };
}

/**
 * Load default permissions from ~/.nexgile-opencode/permissions/default.json
 * Returns null if file doesn't exist or is invalid.
 */
export function loadDefaultPermissions(): PermissionsCustomConfig | null {
  return permissionsAt(join(getAppPermissionsDir(), 'default.json'));
}

// Re-export types from mode-types for external consumers
export {
  PermissionsConfigSchema,
  type ApiEndpointRule,
  type PermissionsConfigFile,
  type CompiledApiEndpointRule,
  type CompiledBashPattern,
  type PermissionPaths,
};

// ============================================================
// Types
// ============================================================

/**
 * Pattern entry with optional comment for error messages.
 * Preserves the comment from permissions.json so we can show helpful hints.
 */
export interface PatternWithComment {
  pattern: string;
  comment?: string;
}

/**
 * Parsed and normalized permissions configuration
 *
 * Note: Explore mode's own blocked tools (Write, Edit, MultiEdit, NotebookEdit) are
 * hardcoded in SAFE_MODE_CONFIG. `blockedTools` here blocks tools in every mode
 * (as deny rules, see core/permission-rules.ts).
 */
export interface PermissionsCustomConfig {
  /** Additional bash patterns to allow (with optional comments for error messages) */
  allowedBashPatterns: PatternWithComment[];
  /** Additional MCP patterns to allow (as regex strings) */
  allowedMcpPatterns: string[];
  /** API endpoint rules for fine-grained control */
  allowedApiEndpoints: ApiEndpointRule[];
  /** File paths to allow writes in Explore mode (glob pattern strings) */
  allowedWritePaths: string[];
  /** Command-specific hints for blocked Bash commands */
  blockedCommandHints: BlockedCommandHintRule[];
  /** Permission rules (issue #13), as written */
  rules: PermissionRule[];
  /** `blockedTools` entries (enforced as deny rules) */
  blockedTools: string[];
  /** Built-in rule set (workspace or app default level) */
  preset?: PermissionPreset;
  /** Not all of the file could be read, so what it forbids is not known: everything that it can forbid is asked first (#2305). `unread`: only just now. */
  unclear?: 'broken' | 'unread';
}

/**
 * Merged permissions config for runtime use
 */
export interface MergedPermissionsConfig {
  /** Blocked tools (Write, Edit, MultiEdit, NotebookEdit) - hardcoded, not configurable */
  blockedTools: Set<string>;
  /** Read-only bash patterns with metadata for helpful error messages */
  readOnlyBashPatterns: CompiledBashPattern[];
  /** Command-specific hints for blocked Bash command explanations */
  blockedCommandHints: CompiledBlockedCommandHint[];
  readOnlyMcpPatterns: RegExp[];
  /** Read verbs from the app defaults, matched as whole words (see ModeConfig.readOnlyMcpVerbs) */
  readOnlyMcpVerbs: string[];
  /** Plain words of the workspace's and the sources' files (see ModeConfig.readOnlyMcpWords) */
  readOnlyMcpWords: Array<{ word: string; source?: string }>;
  /** Fine-grained API endpoint rules */
  allowedApiEndpoints: CompiledApiEndpointRule[];
  /** File paths allowed for writes in Explore mode (glob patterns) */
  allowedWritePaths: string[];
  /** Display name for error messages */
  displayName: string;
  /** Keyboard shortcut hint */
  shortcutHint: string;
  /** Paths to permission files for actionable error messages */
  permissionPaths?: PermissionPaths;
  /** Permission rules from every level, then the preset's (see core/permission-rules.ts) */
  rules: CompiledPermissionRule[];
  /** The preset in effect, if any */
  preset?: PermissionPreset;
  /** One of the files could not be opened (see `PermissionsCustomConfig.unclear`) */
  isUnread?: boolean;
  /** The shell that reads the commands. Absent: bash */
  shell?: CommandShell;
}

/**
 * Context for permissions checking (includes workspace/source/agent info)
 */
export interface PermissionsContext {
  workspaceRootPath: string;
  /** Active source slugs for source-specific rules */
  activeSourceSlugs?: string[];
  /** Commands that this session may run although it only reads (`session-limits.ts`): their beginnings, word by word. */
  readCommands?: readonly string[];
  /** The shell that reads the commands of this session (`commandShellOf`). Absent: bash */
  shell?: CommandShell;
}

// ============================================================
// JSON Parser
// ============================================================

/** The fields of the file that forbid something, or make something asked first. */
const FORBIDDING: ReadonlySet<string> = new Set(['rules', 'blockedTools', 'preset']);

/**
 * What a permissions.json says, without the entries that are none. `unclear` when something of it may have forbidden what nobody knows of any more: the file is cut
 * off or no JSON, or one of its rules cannot be read. One such entry made the whole file count as empty, and what it forbade was open without a word (#2305).
 */
function readPermissions(content: string): { data: PermissionsConfigFile; unclear: boolean } {
  let unclear = false;
  let json: unknown;
  try {
    json = safeJsonParse(content);
  } catch {
    json = fieldsBeforeCut(stripBom(content));
    unclear = true;
  }
  const whole = PermissionsConfigSchema.safeParse(json);
  if (whole.success) return { data: whole.data, unclear };
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { data: {}, unclear: true };
  debug('[SafeMode] Validation errors:', whole.error.issues);
  const wrong = whole.error.issues.map(({ path }) => path);
  const fields = Object.entries(json).filter(([name]) => !wrong.some(path => path.length === 1 && path[0] === name)).map(([name, value]) => [
    name,
    Array.isArray(value) ? value.filter((_, index) => !wrong.some(path => path[0] === name && path[1] === index)) : value,
  ]);
  return {
    data: PermissionsConfigSchema.parse(Object.fromEntries(fields)),
    unclear: unclear || wrong.some(path => path.length === 0 || FORBIDDING.has(String(path[0]))),
  };
}

/** Parses the permissions.json at `path` and notes whether it can be read. One that cannot be opened just now is unclear too. */
function permissionsAt(path: string): PermissionsCustomConfig | null {
  if (!existsSync(path)) return null;
  try {
    const config = parsePermissionsJson(readFileSync(path, 'utf-8'));
    if (config.unclear) noteBrokenFile(path);
    else noteWholeFile(path);
    debug(`[Permissions] Loaded ${path}:`, config);
    return config;
  } catch (error) {
    debug(`[Permissions] Error loading ${path}:`, error);
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    noteUnreadFile(path);
    return { ...parsePermissionsJson('{}'), unclear: 'unread' };
  }
}

/**
 * Parse and validate permissions.json file
 */
export function parsePermissionsJson(content: string): PermissionsCustomConfig {
  const emptyConfig: PermissionsCustomConfig = {
    allowedBashPatterns: [],
    allowedMcpPatterns: [],
    allowedApiEndpoints: [],
    allowedWritePaths: [],
    blockedCommandHints: [],
    rules: [],
    blockedTools: [],
  };

  try {
    const { data, unclear } = readPermissions(content);

    // Normalize patterns (extract string from pattern objects, but NOT for bash - preserve comments)
    const normalizePatterns = (patterns: Array<string | { pattern: string; comment?: string }> | undefined): string[] => {
      if (!patterns) return [];
      return patterns.map(p => typeof p === 'string' ? p : p.pattern);
    };

    // For bash patterns, preserve comments for helpful error messages
    const normalizeBashPatterns = (patterns: Array<string | { pattern: string; comment?: string }> | undefined): PatternWithComment[] => {
      if (!patterns) return [];
      return patterns.map(p => {
        if (typeof p === 'string') {
          return { pattern: p };
        }
        return { pattern: p.pattern, comment: p.comment };
      });
    };

    return {
      allowedBashPatterns: normalizeBashPatterns(data.allowedBashPatterns),
      allowedMcpPatterns: normalizePatterns(data.allowedMcpPatterns),
      allowedApiEndpoints: data.allowedApiEndpoints ?? [],
      allowedWritePaths: normalizePatterns(data.allowedWritePaths),
      blockedCommandHints: data.blockedCommandHints ?? [],
      rules: data.rules ?? [],
      blockedTools: normalizePatterns(data.blockedTools),
      ...(data.preset ? { preset: data.preset } : {}),
      ...(unclear ? { unclear: 'broken' as const } : {}),
    };
  } catch (error) {
    debug('[SafeMode] JSON parse error:', error);
    return { ...emptyConfig, unclear: 'broken' };
  }
}

/**
 * Validate a regex pattern string, return null if invalid
 */
function validateRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

function compileBlockedCommandHint(hint: BlockedCommandHintRule): CompiledBlockedCommandHint | null {
  const command = hint.command.trim().toLowerCase();
  if (!command) return null;

  let whenNotMatchingRegex: RegExp | undefined;
  if (hint.whenNotMatching) {
    const compiled = validateRegex(hint.whenNotMatching);
    if (!compiled) {
      debug(`[Permissions] Invalid blockedCommandHints.whenNotMatching regex, skipping: ${hint.whenNotMatching}`);
      return null;
    }
    whenNotMatchingRegex = compiled;
  }

  return {
    command,
    reason: hint.reason,
    context: hint.context,
    tryInstead: hint.tryInstead,
    example: hint.example,
    whenNotMatching: hint.whenNotMatching,
    whenNotMatchingRegex,
  };
}

/** `list_*`, as the app's own hints write it: the names that begin so. As a regex it was every name with `list` in it, `delete_list` too. */
const BEGINS_SO = /^([a-zA-Z0-9_-]*[_-])\*$/;

/**
 * A source's MCP pattern for its own tools only. `^` is the beginning of the tool's name, and a pattern may also name the source, as the
 * permissions guide shows it (`^mcp__linear__list`). Null: it is about another source, which this file has no say in.
 */
function scopedMcpPattern(pattern: string, sourceSlug: string): string | null {
  const own = `mcp__${sourceSlug}__`;
  const begins = BEGINS_SO.exec(pattern);
  if (begins) return `^${own}${begins[1]}`;
  const isAnchored = /^\^|^mcp__/.test(pattern);
  // Each alternative of `^list|^get` begins so
  const rest = isAnchored ? pattern.replaceAll(new RegExp(`(^|\\|)\\^?(?:${own})?`, 'g'), '$1') : pattern;
  if (/mcp__/.test(rest)) return null;
  return isAnchored ? `^${own}(?:${rest})` : `^${own}.*(?:${rest})`;
}

function shouldCompileBashPattern(pattern: string): boolean {
  if (!FEATURE_FLAGS.craftAgentsCli && pattern.startsWith('^craft-agent\\s')) {
    return false;
  }
  return true;
}

/**
 * Validate permissions config and return errors
 */
export function validatePermissionsConfig(config: PermissionsConfigFile): string[] {
  const errors: string[] = [];

  // Validate regex patterns
  const checkPatterns = (patterns: Array<string | { pattern: string }> | undefined, name: string) => {
    if (!patterns) return;
    for (let i = 0; i < patterns.length; i++) {
      const p = patterns[i];
      if (!p) continue;
      const patternStr = typeof p === 'string' ? p : p.pattern;
      if (!validateRegex(patternStr)) {
        errors.push(`${name}[${i}]: Invalid regex pattern: ${patternStr}`);
      }
    }
  };

  checkPatterns(config.allowedBashPatterns, 'allowedBashPatterns');
  checkPatterns(config.allowedMcpPatterns, 'allowedMcpPatterns');

  // Validate API endpoint patterns
  if (config.allowedApiEndpoints) {
    for (let i = 0; i < config.allowedApiEndpoints.length; i++) {
      const rule = config.allowedApiEndpoints[i];
      if (rule && !validateRegex(rule.path)) {
        errors.push(`allowedApiEndpoints[${i}].path: Invalid regex pattern: ${rule.path}`);
      }
    }
  }

  // Validate blocked command hint conditional regex patterns
  if (config.blockedCommandHints) {
    for (let i = 0; i < config.blockedCommandHints.length; i++) {
      const hint = config.blockedCommandHints[i];
      if (hint?.whenNotMatching && !validateRegex(hint.whenNotMatching)) {
        errors.push(`blockedCommandHints[${i}].whenNotMatching: Invalid regex pattern: ${hint.whenNotMatching}`);
      }
    }
  }

  return errors;
}

// ============================================================
// Storage Functions
// ============================================================

/**
 * Get path to workspace permissions.json
 */
export function getWorkspacePermissionsPath(workspaceRootPath: string): string {
  return join(workspaceRootPath, 'permissions.json');
}

/**
 * Get path to source permissions.json
 */
export function getSourcePermissionsPath(workspaceRootPath: string, sourceSlug: string): string {
  return join(getSourcePath(workspaceRootPath, sourceSlug), 'permissions.json');
}

/**
 * Load workspace-level permissions config
 */
export function loadWorkspacePermissionsConfig(workspaceRootPath: string): PermissionsCustomConfig | null {
  return permissionsAt(getWorkspacePermissionsPath(workspaceRootPath));
}

/**
 * Load source-level permissions config
 */
export function loadSourcePermissionsConfig(
  workspaceRootPath: string,
  sourceSlug: string
): PermissionsCustomConfig | null {
  return permissionsAt(getSourcePermissionsPath(workspaceRootPath, sourceSlug));
}

// ============================================================
// Raw Load / Save (for CLI CRUD — preserves schema-level structure)
// ============================================================

/** Null for a file that is not valid: whoever wants to change it says so, and leaves it as it is. */
function rawPermissionsAt(filePath: string): PermissionsConfigFile | null {
  try {
    const result = PermissionsConfigSchema.safeParse(safeJsonParse(readFileSync(filePath, 'utf-8')));
    if (result.success) return result.data;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  noteBrokenFile(filePath);
  return null;
}

/**
 * Load raw PermissionsConfigFile from a workspace permissions.json.
 * Returns the Zod-parsed schema object (not the normalized runtime config).
 * Returns null if the file doesn't exist.
 */
export function loadRawWorkspacePermissions(workspaceRootPath: string): PermissionsConfigFile | null {
  const filePath = getWorkspacePermissionsPath(workspaceRootPath);
  if (!existsSync(filePath)) return null;
  return rawPermissionsAt(filePath);
}

/**
 * Load raw PermissionsConfigFile from a source permissions.json.
 * Returns null if the file doesn't exist.
 */
export function loadRawSourcePermissions(workspaceRootPath: string, sourceSlug: string): PermissionsConfigFile | null {
  const filePath = getSourcePermissionsPath(workspaceRootPath, sourceSlug);
  if (!existsSync(filePath)) return null;
  return rawPermissionsAt(filePath);
}

/**
 * Save a PermissionsConfigFile to the workspace permissions.json.
 */
export function saveWorkspacePermissions(workspaceRootPath: string, config: PermissionsConfigFile): void {
  const filePath = getWorkspacePermissionsPath(workspaceRootPath);
  mkdirSync(workspaceRootPath, { recursive: true });
  saveFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`);
  permissionsConfigCache.invalidateWorkspace(workspaceRootPath);
}

/**
 * Save a PermissionsConfigFile to a source permissions.json.
 */
export function saveSourcePermissions(workspaceRootPath: string, sourceSlug: string, config: PermissionsConfigFile): void {
  const filePath = getSourcePermissionsPath(workspaceRootPath, sourceSlug);
  const sourceDir = getSourcePath(workspaceRootPath, sourceSlug);
  mkdirSync(sourceDir, { recursive: true });
  saveFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`);
  permissionsConfigCache.invalidateSource(workspaceRootPath, sourceSlug);
}

/**
 * Add a rule to the workspace (or a source's) permissions.json, unless the same
 * rule is already there. Used by "Always deny" and the per-tool settings. A file
 * that exists but does not parse is left alone (throws), so nothing is lost.
 */
export function addPermissionRule(workspaceRootPath: string, rule: PermissionRule, sourceSlug?: string): boolean {
  const filePath = sourceSlug ? getSourcePermissionsPath(workspaceRootPath, sourceSlug) : getWorkspacePermissionsPath(workspaceRootPath);
  const existing = sourceSlug ? loadRawSourcePermissions(workspaceRootPath, sourceSlug) : loadRawWorkspacePermissions(workspaceRootPath);
  if (!existing && existsSync(filePath)) throw new Error(`${filePath} is not valid; fix it before adding rules`);
  const config: PermissionsConfigFile = existing ?? {};
  const rules = config.rules ?? [];
  if (rules.some(r => samePermissionRule(r, rule))) return false;
  const next = { ...config, rules: [...rules, rule] };
  if (sourceSlug) saveSourcePermissions(workspaceRootPath, sourceSlug, next);
  else saveWorkspacePermissions(workspaceRootPath, next);
  return true;
}

/**
 * Set the effect for one connector tool in the source's permissions.json, replacing
 * any earlier rule for exactly that tool. `null` removes it (back to the mode's default).
 * Returns the rules as saved.
 */
export function setConnectorToolRule(
  workspaceRootPath: string,
  sourceSlug: string,
  capability: 'mcp' | 'api',
  match: string,
  effect: PermissionRule['effect'] | null,
): PermissionRule[] {
  const filePath = getSourcePermissionsPath(workspaceRootPath, sourceSlug);
  const existing = loadRawSourcePermissions(workspaceRootPath, sourceSlug);
  if (!existing && existsSync(filePath)) throw new Error(`${filePath} is not valid; fix it before changing tool permissions`);
  const config: PermissionsConfigFile = existing ?? {};
  const rules = (config.rules ?? []).filter(r => !(r.capability === capability && r.match === match && (!r.source || r.source === sourceSlug)));
  if (effect) rules.push({ capability, match, effect });
  saveSourcePermissions(workspaceRootPath, sourceSlug, { ...config, rules });
  return rules;
}

/**
 * Remove a rule from the workspace permissions.json (Settings → Permissions → Saved rules).
 * Returns the rules as saved; false when the rule was not there.
 */
export function removePermissionRule(workspaceRootPath: string, rule: PermissionRule): PermissionRule[] | false {
  const filePath = getWorkspacePermissionsPath(workspaceRootPath);
  const existing = loadRawWorkspacePermissions(workspaceRootPath);
  if (!existing && existsSync(filePath)) throw new Error(`${filePath} is not valid; fix it before removing rules`);
  const rules = existing?.rules ?? [];
  const index = rules.findIndex(r => samePermissionRule(r, rule));
  if (index < 0) return false;
  const next = rules.filter((_, i) => i !== index);
  saveWorkspacePermissions(workspaceRootPath, { ...existing, rules: next });
  return next;
}

/** Set (or clear, with null) the workspace's permission preset. */
export function setWorkspacePermissionPreset(workspaceRootPath: string, preset: PermissionPreset | null): void {
  const filePath = getWorkspacePermissionsPath(workspaceRootPath);
  const existing = loadRawWorkspacePermissions(workspaceRootPath);
  if (!existing && existsSync(filePath)) throw new Error(`${filePath} is not valid; fix it before changing the preset`);
  const { preset: _old, ...rest } = existing ?? {};
  saveWorkspacePermissions(workspaceRootPath, preset ? { ...rest, preset } : rest);
}

// ============================================================
// Config Cache
// ============================================================

/**
 * In-memory cache for parsed permissions configs
 * Invalidated on file changes via ConfigWatcher
 */
class PermissionsConfigCache {
  private workspaceConfigs: Map<string, PermissionsCustomConfig | null> = new Map();
  private sourceConfigs: Map<string, PermissionsCustomConfig | null> = new Map();
  private mergedConfigs: Map<string, MergedPermissionsConfig> = new Map();

  // App-level default permissions (loaded from ~/.nexgile-opencode/permissions/default.json)
  private defaultConfig: PermissionsCustomConfig | null | undefined = undefined; // undefined = not loaded yet

  /**
   * Get or load app-level default permissions
   * These come from ~/.nexgile-opencode/permissions/default.json
   */
  private getDefaultConfig(): PermissionsCustomConfig | null {
    if (this.defaultConfig === undefined) {
      const config = loadDefaultPermissions();
      if (config?.unclear === 'unread') return config;
      this.defaultConfig = config;
    }
    return this.defaultConfig;
  }

  /**
   * Get or load workspace config
   */
  getWorkspaceConfig(workspaceRootPath: string): PermissionsCustomConfig | null {
    if (!this.workspaceConfigs.has(workspaceRootPath)) {
      const config = loadWorkspacePermissionsConfig(workspaceRootPath);
      if (config?.unclear === 'unread') return config;
      this.workspaceConfigs.set(workspaceRootPath, config);
    }
    return this.workspaceConfigs.get(workspaceRootPath) ?? null;
  }

  /**
   * Get or load source config
   */
  getSourceConfig(workspaceRootPath: string, sourceSlug: string): PermissionsCustomConfig | null {
    const key = `${workspaceRootPath}::${sourceSlug}`;
    if (!this.sourceConfigs.has(key)) {
      const config = loadSourcePermissionsConfig(workspaceRootPath, sourceSlug);
      if (config?.unclear === 'unread') return config;
      this.sourceConfigs.set(key, config);
    }
    return this.sourceConfigs.get(key) ?? null;
  }

  /**
   * Invalidate app-level default permissions (called by ConfigWatcher)
   * This clears all merged configs since defaults affect everything
   */
  invalidateDefaults(): void {
    debug('[Permissions] Invalidating app-level default permissions');
    this.defaultConfig = undefined;
    // Clear ALL merged configs since defaults affect everything
    this.mergedConfigs.clear();
  }

  /**
   * Invalidate workspace config (called by ConfigWatcher)
   */
  invalidateWorkspace(workspaceRootPath: string): void {
    debug(`[Permissions] Invalidating workspace config: ${workspaceRootPath}`);
    this.workspaceConfigs.delete(workspaceRootPath);
    // Clear all merged configs for this workspace
    for (const key of this.mergedConfigs.keys()) {
      if (key.startsWith(`${workspaceRootPath}::`)) {
        this.mergedConfigs.delete(key);
      }
    }
  }

  /**
   * Invalidate source config (called by ConfigWatcher)
   */
  invalidateSource(workspaceRootPath: string, sourceSlug: string): void {
    debug(`[Permissions] Invalidating source config: ${workspaceRootPath}/${sourceSlug}`);
    this.sourceConfigs.delete(`${workspaceRootPath}::${sourceSlug}`);
    // Clear merged configs that include this source
    // Cache key format: "{workspaceRootPath}::{source1},{source2},...::{what else decides}"
    // Use precise matching to avoid false positives (e.g., "linear" matching "linear-triage")
    for (const key of this.mergedConfigs.keys()) {
      if (!key.startsWith(`${workspaceRootPath}::`)) continue;

      // The sources stand between the first :: and the next
      const sourcesStr = key.slice(workspaceRootPath.length + 2).split('::')[0];
      if (!sourcesStr) continue;

      // Check for exact match: at start, end, or between commas
      const sources = sourcesStr.split(',');
      if (sources.includes(sourceSlug)) {
        this.mergedConfigs.delete(key);
      }
    }
  }


  /**
   * Get merged config for a context (workspace + active sources)
   * Uses additive merging: custom configs extend defaults
   */
  getMergedConfig(context: PermissionsContext): MergedPermissionsConfig {
    const cacheKey = this.buildCacheKey(context);

    if (!this.mergedConfigs.has(cacheKey)) {
      const merged = this.buildMergedConfig(context);
      // A file that could not be opened just now is tried again at the next call
      if (merged.isUnread) return merged;
      this.mergedConfigs.set(cacheKey, merged);
    }

    return this.mergedConfigs.get(cacheKey)!;
  }

  private buildMergedConfig(context: PermissionsContext): MergedPermissionsConfig {
    const defaults = SAFE_MODE_CONFIG;

    // Start with hardcoded fallback defaults (blocked tools are fixed, display settings)
    // blockedTools (Write, Edit, MultiEdit, NotebookEdit) come from SAFE_MODE_CONFIG
    // and cannot be modified via permissions.json
    const merged: MergedPermissionsConfig = {
      blockedTools: new Set(defaults.blockedTools),
      readOnlyBashPatterns: [...defaults.readOnlyBashPatterns],
      blockedCommandHints: [...(defaults.blockedCommandHints ?? [])],
      readOnlyMcpPatterns: [...defaults.readOnlyMcpPatterns],
      readOnlyMcpVerbs: [...(defaults.readOnlyMcpVerbs ?? [])],
      readOnlyMcpWords: [],
      allowedApiEndpoints: [],
      allowedWritePaths: [],
      displayName: defaults.displayName,
      shortcutHint: defaults.shortcutHint,
      // Add permission file paths for actionable error messages
      permissionPaths: {
        workspacePath: getWorkspacePermissionsPath(context.workspaceRootPath),
        appDefaultPath: join(getAppPermissionsDir(), 'default.json'),
        docsPath: join(CONFIG_DIR, 'docs', 'permissions.md'),
      },
      rules: [],
      ...(context.shell ? { shell: context.shell } : {}),
    };

    // Load and apply app-level default permissions from JSON
    // This is where the actual bash/MCP patterns come from
    const defaultConfig = this.getDefaultConfig();
    if (defaultConfig) {
      this.applyDefaultConfig(merged, defaultConfig);
      this.applyRules(merged, defaultConfig, 'default', join(getAppPermissionsDir(), 'default.json'));
    }

    // Add workspace-level customizations
    const wsConfig = this.getWorkspaceConfig(context.workspaceRootPath);
    if (wsConfig) {
      this.applyCustomConfig(merged, wsConfig);
      this.applyRules(merged, wsConfig, 'workspace', getWorkspacePermissionsPath(context.workspaceRootPath));
    }

    // Add source-level customizations (additive, with auto-scoped MCP patterns)
    if (context.activeSourceSlugs) {
      for (const sourceSlug of context.activeSourceSlugs) {
        const srcConfig = this.getSourceConfig(context.workspaceRootPath, sourceSlug);
        if (srcConfig) {
          // Use applySourceConfig which auto-scopes MCP patterns to this source
          this.applySourceConfig(merged, srcConfig, sourceSlug);
          this.applyRules(merged, srcConfig, 'source', getSourcePermissionsPath(context.workspaceRootPath, sourceSlug), sourceSlug);
        }
      }
    }

    // What somebody said only reads, for this session (AUT-6)
    for (const command of context.readCommands ?? []) {
      const words = command.trim().split(/\s+/);
      const source = `^${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}(?=\\s|$)`;
      merged.readOnlyBashPatterns.push({ regex: new RegExp(source), source, comment: 'A command that this thread may run to read', named: words.length });
    }

    // The preset's rules come last: the workspace's own rules are checked first.
    const preset = wsConfig?.preset ?? defaultConfig?.preset;
    if (preset) {
      merged.preset = preset;
      merged.rules.push(...compilePresetRules(preset));
    }

    return merged;
  }

  /** Compile `rules` and `blockedTools` (as deny rules) of one permissions file. */
  private applyRules(
    merged: MergedPermissionsConfig,
    config: PermissionsCustomConfig,
    origin: PermissionRuleOrigin,
    file: string,
    scopeSource?: string,
  ): void {
    if (config.unclear === 'unread') merged.isUnread = true;
    const asked = new Set<PermissionRuleCapability>(config.unclear ? scopeSource ? ['mcp', 'api'] : ['shell', 'file_write', 'mcp', 'api', 'web'] : []);
    for (const rule of [...blockedToolsToRules(config.blockedTools, scopeSource), ...config.rules]) {
      const compiled = compilePermissionRule(rule, origin, { scopeSource, file });
      if (compiled) { merged.rules.push(compiled); continue; }
      debug(`[Permissions] Invalid permission rule in ${file}, skipping: ${JSON.stringify(rule)}`);
      // What it was to hold is not known (`re:` with a mistake in it), so all of its kind is asked
      if (rule.effect !== 'allow') asked.add(rule.capability);
    }
    for (const capability of asked) {
      const rule = { capability, match: capability === 'file_write' ? 're:.' : '*', effect: 'ask' as const, comment: `Not all rules in ${basename(file)} can be read` };
      merged.rules.push(compilePermissionRule(rule, origin, { scopeSource, file })!);
    }
  }

  /**
   * Apply app-level default config (from default.json)
   * This adds bash/MCP patterns from the JSON config. Blocked tools are hardcoded
   * in SAFE_MODE_CONFIG and not loaded from JSON.
   */
  private applyDefaultConfig(merged: MergedPermissionsConfig, config: PermissionsCustomConfig): void {
    // Add allowed bash patterns (as CompiledBashPattern with metadata for error messages)
    for (const patternEntry of config.allowedBashPatterns) {
      if (!shouldCompileBashPattern(patternEntry.pattern)) {
        debug(`[Permissions] Skipping craft-agent bash pattern (feature disabled): ${patternEntry.pattern}`);
        continue;
      }

      const regex = validateRegex(patternEntry.pattern);
      if (regex) {
        merged.readOnlyBashPatterns.push({
          regex,
          source: patternEntry.pattern,
          comment: patternEntry.comment,
        });
      } else {
        debug(`[Permissions] Invalid default bash pattern, skipping: ${patternEntry.pattern}`);
      }
    }

    // Add allowed MCP patterns. Plain words ("get", "list") are read verbs matched as whole
    // words of the tool name; as raw regexes they matched substrings of the full
    // `mcp__<source>__<tool>` name (`delete_account` contains "count"). Real regexes stay regexes.
    for (const pattern of config.allowedMcpPatterns) {
      if (isPlainMcpVerb(pattern)) {
        merged.readOnlyMcpVerbs.push(pattern);
        continue;
      }
      const regex = validateRegex(pattern);
      if (regex) {
        merged.readOnlyMcpPatterns.push(regex);
      } else {
        debug(`[Permissions] Invalid default MCP pattern, skipping: ${pattern}`);
      }
    }

    // Add allowed API endpoints
    for (const rule of config.allowedApiEndpoints) {
      const pathRegex = validateRegex(rule.path);
      if (pathRegex) {
        merged.allowedApiEndpoints.push({
          method: rule.method,
          pathPattern: pathRegex,
        });
      }
    }

    // Add allowed write paths
    for (const pattern of config.allowedWritePaths) {
      merged.allowedWritePaths.push(pattern);
    }

    // Add blocked command hints (contextual guidance for blocked bash commands)
    for (const hint of config.blockedCommandHints) {
      const compiled = compileBlockedCommandHint(hint);
      if (compiled) {
        merged.blockedCommandHints.push(compiled);
      }
    }
  }

  private applyCustomConfig(merged: MergedPermissionsConfig, custom: PermissionsCustomConfig): void {
    // Add allowed bash patterns (making config more permissive)
    for (const patternEntry of custom.allowedBashPatterns) {
      if (!shouldCompileBashPattern(patternEntry.pattern)) {
        debug(`[Permissions] Skipping craft-agent bash pattern (feature disabled): ${patternEntry.pattern}`);
        continue;
      }

      const regex = validateRegex(patternEntry.pattern);
      if (regex) {
        merged.readOnlyBashPatterns.push({
          regex,
          source: patternEntry.pattern,
          comment: patternEntry.comment,
        });
      } else {
        debug(`[Permissions] Invalid bash pattern, skipping: ${patternEntry.pattern}`);
      }
    }

    // Add allowed MCP patterns. A plain word is one here too: as a regex `list` also matched `delete_list` and each tool of `playlist`
    for (const pattern of custom.allowedMcpPatterns) {
      if (isPlainMcpVerb(pattern)) {
        merged.readOnlyMcpWords.push({ word: pattern });
        continue;
      }
      const begins = BEGINS_SO.exec(pattern);
      const regex = validateRegex(begins ? `^mcp__(?:(?!__).)+__${begins[1]}` : pattern);
      if (regex) {
        merged.readOnlyMcpPatterns.push(regex);
      } else {
        debug(`[Permissions] Invalid MCP pattern, skipping: ${pattern}`);
      }
    }

    // Add allowed API endpoints (fine-grained)
    for (const rule of custom.allowedApiEndpoints) {
      const pathRegex = validateRegex(rule.path);
      if (pathRegex) {
        merged.allowedApiEndpoints.push({
          method: rule.method,
          pathPattern: pathRegex,
        });
      } else {
        debug(`[Permissions] Invalid API endpoint path pattern, skipping: ${rule.path}`);
      }
    }

    // Add allowed write paths (glob patterns, stored as strings)
    for (const pattern of custom.allowedWritePaths) {
      merged.allowedWritePaths.push(pattern);
    }

    // Add blocked command hints
    for (const hint of custom.blockedCommandHints) {
      const compiled = compileBlockedCommandHint(hint);
      if (compiled) {
        merged.blockedCommandHints.push(compiled);
      }
    }
  }

  /**
   * Apply source-specific config with auto-scoped MCP patterns.
   * MCP patterns in a source's permissions.json are automatically prefixed with
   * mcp__<sourceSlug>__ so they only apply to that source's tools.
   * This prevents cross-source leakage when using simple patterns like "list".
   */
  private applySourceConfig(
    merged: MergedPermissionsConfig,
    custom: PermissionsCustomConfig,
    sourceSlug: string
  ): void {
    // Write paths - apply normally (global effect)
    for (const pattern of custom.allowedWritePaths) {
      merged.allowedWritePaths.push(pattern);
    }

    // MCP patterns - AUTO-SCOPE to this source
    // User writes: "list" → a tool of THIS source with the word `list` in its own name; "list_.*" → "^mcp__<sourceSlug>__.*list_.*"
    for (const pattern of custom.allowedMcpPatterns) {
      if (isPlainMcpVerb(pattern)) {
        merged.readOnlyMcpWords.push({ word: pattern, source: sourceSlug });
        continue;
      }
      const scopedPattern = scopedMcpPattern(pattern, sourceSlug);
      const regex = scopedPattern && validateRegex(scopedPattern);
      if (regex) {
        merged.readOnlyMcpPatterns.push(regex);
        debug(`[Permissions] Scoped MCP pattern for ${sourceSlug}: ${pattern} → ${scopedPattern}`);
      } else {
        debug(`[Permissions] Invalid MCP pattern after scoping, skipping: ${pattern}`);
      }
    }

    // Bash patterns - apply normally (not source-specific)
    for (const patternEntry of custom.allowedBashPatterns) {
      if (!shouldCompileBashPattern(patternEntry.pattern)) {
        debug(`[Permissions] Skipping craft-agent bash pattern (feature disabled): ${patternEntry.pattern}`);
        continue;
      }

      const regex = validateRegex(patternEntry.pattern);
      if (regex) {
        merged.readOnlyBashPatterns.push({
          regex,
          source: patternEntry.pattern,
          comment: patternEntry.comment,
        });
      } else {
        debug(`[Permissions] Invalid bash pattern, skipping: ${patternEntry.pattern}`);
      }
    }

    // API endpoints - this source's only: `POST ^/search` of one API says nothing about another one
    for (const rule of custom.allowedApiEndpoints) {
      const pathRegex = validateRegex(rule.path);
      if (pathRegex) {
        merged.allowedApiEndpoints.push({
          method: rule.method,
          pathPattern: pathRegex,
          source: sourceSlug,
        });
      } else {
        debug(`[Permissions] Invalid API endpoint path pattern, skipping: ${rule.path}`);
      }
    }

    // Blocked command hints - apply normally (bash is session-level)
    for (const hint of custom.blockedCommandHints) {
      const compiled = compileBlockedCommandHint(hint);
      if (compiled) {
        merged.blockedCommandHints.push(compiled);
      }
    }
  }

  private buildCacheKey(context: PermissionsContext): string {
    const sources = context.activeSourceSlugs?.sort().join(',') ?? '';
    return `${context.workspaceRootPath}::${sources}${context.readCommands?.length ? `::${JSON.stringify(context.readCommands)}` : ''}${context.shell ? `::${context.shell}` : ''}`;
  }

  /**
   * Clear all cached configs
   */
  clear(): void {
    this.defaultConfig = undefined;
    this.workspaceConfigs.clear();
    this.sourceConfigs.clear();
    this.mergedConfigs.clear();
  }
}

// Singleton instance
export const permissionsConfigCache = new PermissionsConfigCache();
