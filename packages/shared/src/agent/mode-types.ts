/**
 * Mode Types and Constants
 *
 * Pure types and UI configuration for permission modes.
 * This file has NO runtime dependencies - safe for browser bundling.
 *
 * For runtime mode management functions, use './mode-manager.ts'
 */

import { z } from 'zod';

// ============================================================
// Permission Mode Types
// ============================================================

/**
 * Available permission modes (internal storage keys).
 *
 * UI-facing canonical names are:
 * - explore  -> safe
 * - ask      -> ask
 * - guarded  -> guarded
 * - execute  -> allow-all
 *
 * `guarded` runs like Execute, except that each call that is not read-only is
 * screened first (`core/guarded-mode.ts`): built-in rules, plus the AI decision
 * model when its `guardedMode` feature is on, flag calls that are hard to undo,
 * reach other people or services, or change the machine outside the project; a
 * flagged call becomes a permission prompt (or is blocked when nobody can answer).
 * It is the default for new sessions. Execute itself is never screened.
 */
export type PermissionMode = 'safe' | 'ask' | 'guarded' | 'allow-all';

/**
 * Canonical mode names used in user-facing/session-state surfaces.
 */
export type PermissionModeCanonical = 'explore' | 'ask' | 'guarded' | 'execute';

/** Every mode, strictest → loosest (what `clampPermissionMode` compares, and the mode pickers' order). */
export const PERMISSION_MODE_ORDER: PermissionMode[] = ['safe', 'ask', 'guarded', 'allow-all'];

/** The SHIFT+TAB cycle when a workspace lists no modes of its own: every mode. */
export const DEFAULT_PERMISSION_MODES: PermissionMode[] = [...PERMISSION_MODE_ORDER];

/** The mode new sessions start in unless the workspace sets another (issue #14). */
export const DEFAULT_NEW_SESSION_PERMISSION_MODE: PermissionMode = 'guarded';

/** Modes a picker offers, in {@link PERMISSION_MODE_ORDER}. All four are always available. */
export function availablePermissionModes(): PermissionMode[] {
  return [...PERMISSION_MODE_ORDER];
}

/**
 * Modes that run tool calls without Ask-mode prompts: Execute, and Guarded
 * (whose prompts come from its screen, `core/guarded-mode.ts`).
 */
export function isAutonomousPermissionMode(mode: PermissionMode): boolean {
  return mode === 'allow-all' || mode === 'guarded';
}

/**
 * Mode to run an approved plan in when leaving Explore: back to Guarded if the
 * session came from Guarded (its risk check keeps applying), otherwise Execute.
 */
export function planExecutionMode(previous: PermissionMode | undefined): PermissionMode {
  return previous === 'guarded' ? 'guarded' : 'allow-all';
}

/** Type guard for values that arrive untyped (RPC payloads, stored files). */
export function isPermissionMode(value: unknown): value is PermissionMode {
  return typeof value === 'string' && (PERMISSION_MODE_ORDER as readonly string[]).includes(value);
}

/**
 * `requested`, lowered to `ceiling` when it is looser (safe < ask < guarded < allow-all).
 * Keeps a mode chosen by the model (e.g. `spawn_session`) from exceeding the
 * mode of the session that asked for it.
 */
export function clampPermissionMode(requested: PermissionMode | undefined, ceiling: PermissionMode): PermissionMode {
  if (!requested) return ceiling;
  return PERMISSION_MODE_ORDER.indexOf(requested) > PERMISSION_MODE_ORDER.indexOf(ceiling) ? ceiling : requested;
}

/**
 * Internal -> canonical mapping.
 */
export const PERMISSION_MODE_TO_CANONICAL: Record<PermissionMode, PermissionModeCanonical> = {
  safe: 'explore',
  ask: 'ask',
  guarded: 'guarded',
  'allow-all': 'execute',
};

/**
 * Canonical -> internal mapping.
 */
export const CANONICAL_TO_PERMISSION_MODE: Record<PermissionModeCanonical, PermissionMode> = {
  explore: 'safe',
  ask: 'ask',
  guarded: 'guarded',
  execute: 'allow-all',
};

/**
 * Convert internal mode key to canonical user-facing mode name.
 */
export function toCanonicalPermissionMode(mode: PermissionMode): PermissionModeCanonical {
  return PERMISSION_MODE_TO_CANONICAL[mode];
}

/**
 * Parse user-facing mode names into internal mode keys.
 *
 * Accepts canonical values (explore/ask/guarded/execute) and legacy aliases
 * (safe/allow-all, ask-to-edit) for backward compatibility.
 */
export function parsePermissionMode(mode: string): PermissionMode | null {
  const normalized = mode.trim().toLowerCase();

  if (normalized === 'safe') return 'safe';
  if (normalized === 'ask') return 'ask';
  if (normalized === 'allow-all') return 'allow-all';
  if (normalized === 'guarded') return 'guarded';

  if (normalized === 'explore') return 'safe';
  if (normalized === 'execute') return 'allow-all';
  if (normalized === 'ask-to-edit' || normalized === 'ask_to_edit' || normalized === 'ask to edit') return 'ask';

  return null;
}

// ============================================================
// Permissions Config Types (Browser-safe Zod schemas)
// ============================================================

/**
 * API endpoint rule - method + path pattern
 */
const ApiEndpointRuleSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
  path: z.string().describe('Regex pattern for API path'),
  comment: z.string().optional(),
});

export type ApiEndpointRule = z.infer<typeof ApiEndpointRuleSchema>;

/**
 * Pattern with optional comment
 */
const PatternSchema = z.union([
  z.string(),
  z.object({
    pattern: z.string(),
    comment: z.string().optional(),
  }),
]);

/**
 * Command-specific block hint for clearer Explore-mode rejection messages.
 */
const BlockedCommandHintSchema = z.object({
  /** Command name (normalized lowercase base command, e.g. "printf") */
  command: z.string(),
  /** Primary reason shown when command is blocked */
  reason: z.string(),
  /** Additional policy/risk context */
  context: z.string().optional(),
  /** Suggested alternatives or next actions */
  tryInstead: z.array(z.string()).optional(),
  /** Concrete example command */
  example: z.string().optional(),
  /** Apply this hint only when the command does NOT match this regex */
  whenNotMatching: z.string().optional(),
});

export type BlockedCommandHintRule = z.infer<typeof BlockedCommandHintSchema>;

// ============================================================
// Permission rules (issue #13: capability, match, effect)
// ============================================================

/** What a rule is about: a shell command, a file write, a connector (MCP or API) tool, or any tool by name. */
export const PERMISSION_RULE_CAPABILITIES = ['shell', 'file_write', 'mcp', 'api', 'tool'] as const;
export type PermissionRuleCapability = typeof PERMISSION_RULE_CAPABILITIES[number];

/** `deny` blocks in every mode, `ask` always asks (never remembered), `allow` runs without asking. */
export const PERMISSION_RULE_EFFECTS = ['allow', 'ask', 'deny'] as const;
export type PermissionRuleEffect = typeof PERMISSION_RULE_EFFECTS[number];

/** Built-in rule sets a workspace can start from (see `core/permission-rules.ts`). */
export const PERMISSION_PRESETS = ['strict', 'balanced', 'trusted'] as const;
export type PermissionPreset = typeof PERMISSION_PRESETS[number];

export const PermissionRuleSchema = z.object({
  capability: z.enum(PERMISSION_RULE_CAPABILITIES),
  /**
   * What to match. A glob (`git push *`, `delete_*`, `src/**`), a regex with a `re:` prefix,
   * or a risk class: `@irreversible`, `@external`, `@outside_workspace`, `@risky` (any of them).
   */
  match: z.string().min(1),
  /** Connector slug, for `mcp` and `api` rules. Rules in a source's permissions.json get it automatically. */
  source: z.string().optional(),
  effect: z.enum(PERMISSION_RULE_EFFECTS),
  comment: z.string().optional(),
});

export type PermissionRule = z.infer<typeof PermissionRuleSchema>;

/**
 * Permissions JSON configuration schema
 *
 * Note: Core write tools (Write, Edit, MultiEdit, NotebookEdit) are hardcoded in
 * SAFE_MODE_CONFIG and always blocked in Explore mode. The blockedTools field
 * allows users to block additional tools beyond these defaults.
 */
export const PermissionsConfigSchema = z.object({
  /** Version date for migration (ISO format: "2026-02-07") */
  version: z.string().optional(),
  /** Bash command patterns to allow (regex strings) */
  allowedBashPatterns: z.array(PatternSchema).optional(),
  /** MCP tool patterns to allow (regex strings) */
  allowedMcpPatterns: z.array(PatternSchema).optional(),
  /** API endpoint rules - method + path pattern */
  allowedApiEndpoints: z.array(ApiEndpointRuleSchema).optional(),
  /** File paths to allow writes in Explore mode (glob patterns) */
  allowedWritePaths: z.array(PatternSchema).optional(),
  /** Tools to block in every mode (each becomes a `deny` rule; in a source's file, scoped to that source) */
  blockedTools: z.array(PatternSchema).optional(),
  /** Built-in rule set applied after `rules` (workspace or app default level) */
  preset: z.enum(PERMISSION_PRESETS).optional(),
  /** Permission rules: capability + match + effect (deny > ask > allow) */
  rules: z.array(PermissionRuleSchema).optional(),
  /** Command-specific hint messages for blocked Bash commands */
  blockedCommandHints: z.array(BlockedCommandHintSchema).optional(),
});

export type PermissionsConfigFile = z.infer<typeof PermissionsConfigSchema>;

// ============================================================
// Mode Config Types
// ============================================================

/**
 * Compiled API endpoint rule for runtime checking
 */
export interface CompiledApiEndpointRule {
  method: string;
  pathPattern: RegExp;
}

/**
 * Compiled bash pattern with metadata for error messages.
 * Stores the original pattern string and comment alongside the compiled RegExp
 * so we can provide helpful error messages when commands don't match.
 */
export interface CompiledBashPattern {
  /** Compiled regex for matching */
  regex: RegExp;
  /** Original pattern string (for error messages) */
  source: string;
  /** Human-readable comment explaining what this pattern allows */
  comment?: string;
}

/**
 * Runtime command-specific hint for blocked Bash commands.
 */
export interface CompiledBlockedCommandHint {
  /** Base command token (lowercase), e.g. "printf" */
  command: string;
  reason: string;
  context?: string;
  tryInstead?: string[];
  example?: string;
  /** Optional condition: hint applies only when command does NOT match this regex */
  whenNotMatching?: string;
  whenNotMatchingRegex?: RegExp;
}

/**
 * Analysis of why a command didn't match a pattern.
 * Used by incr-regex-package to provide detailed diagnostics showing
 * exactly WHERE matching failed and what was expected.
 */
export interface MismatchAnalysis {
  /** How much of the command matched before failure */
  matchedPrefix: string;
  /** Character position where matching stopped */
  failedAtPosition: number;
  /** The token/word that caused the mismatch */
  failedToken: string;
  /** The pattern that got closest to matching */
  bestMatchPattern?: {
    source: string;
    comment?: string;
  };
  /** Actionable suggestion for the user/agent */
  suggestion?: string;
}

/**
 * Paths to permissions configuration files.
 * Used in error messages to guide the agent on how to customize permissions.
 */
export interface PermissionPaths {
  /** Path to workspace-level permissions.json */
  workspacePath: string;
  /** Path to app-level default.json */
  appDefaultPath: string;
  /** Path to permissions documentation */
  docsPath: string;
}

/**
 * Safe mode configuration - defines behavior for read-only mode
 */
export interface ModeConfig {
  /** Tools that are always blocked in safe mode (Write, Edit, etc.) - hardcoded, not configurable */
  blockedTools: Set<string>;
  /** Read-only Bash command patterns with metadata for helpful error messages */
  readOnlyBashPatterns: CompiledBashPattern[];
  /** Command-specific hints shown when blocked Bash commands are rejected */
  blockedCommandHints?: CompiledBlockedCommandHint[];
  /** Read-only MCP patterns (tools matching these are allowed) */
  readOnlyMcpPatterns: RegExp[];
  /**
   * Read verbs from the app defaults ("get", "list", ...), matched as whole words
   * of the tool's own name with a write-verb veto (mcp-tool-names.ts), not as
   * substrings of `mcp__<source>__<tool>`.
   */
  readOnlyMcpVerbs?: string[];
  /** Fine-grained API endpoint rules (method + path pattern) */
  allowedApiEndpoints: CompiledApiEndpointRule[];
  /** File paths allowed for writes in Explore mode (glob patterns) */
  allowedWritePaths?: string[];
  /** User-friendly name */
  displayName: string;
  /** Keyboard shortcut hint */
  shortcutHint: string;
  /** Paths to permission files for actionable error messages */
  permissionPaths?: PermissionPaths;
}

// ============================================================
// Safe Mode Configuration (Browser-safe - pure data)
// ============================================================

/**
 * Minimal fallback configuration for safe mode.
 *
 * The actual patterns are loaded from ~/.nexgile/permissions/default.json
 * at runtime by PermissionsConfigCache. This fallback ensures the app works
 * even if the JSON file is missing or invalid.
 *
 * To customize allowed commands, edit ~/.nexgile/permissions/default.json
 */
export const SAFE_MODE_CONFIG: ModeConfig = {
  // Tools that are always blocked (no read-only variant) - these are hardcoded
  // as they represent fundamental write operations that should never be allowed
  // in Explore mode regardless of user configuration
  blockedTools: new Set([
    'Write',
    'Edit',
    'MultiEdit',
    'NotebookEdit',
  ]),
  // Empty fallbacks - actual patterns loaded from default.json
  // If default.json is missing, no bash commands will be auto-allowed in Explore mode
  readOnlyBashPatterns: [],
  blockedCommandHints: [],
  readOnlyMcpPatterns: [],
  readOnlyMcpVerbs: [],
  allowedApiEndpoints: [],
  displayName: 'Explore',
  shortcutHint: 'SHIFT+TAB',
};

/**
 * Display configuration for each mode
 */
export const PERMISSION_MODE_CONFIG: Record<PermissionMode, {
  displayName: string;
  shortName: string;
  description: string;
  /** SVG path data for the icon (viewBox 0 0 24 24, stroke-based) */
  svgPath: string;
  /** Tailwind color classes for consistent theming */
  colorClass: {
    /** Text color class (e.g., 'text-info') */
    text: string;
    /** Background color class (e.g., 'bg-info') */
    bg: string;
    /** Border color class (e.g., 'border-info') */
    border: string;
  };
}> = {
  'safe': {
    displayName: 'Explore',
    shortName: 'Explore',
    description: 'Read-only exploration. Blocks writes, never prompts.',
    // Compass icon from Lucide
    svgPath: 'M16.24 7.76l-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z',
    colorClass: {
      text: 'text-foreground/60',
      bg: 'bg-foreground/60',
      border: 'border-foreground/60',
    },
  },
  'ask': {
    displayName: 'Ask to Edit',
    shortName: 'Ask',
    description: 'Prompts before making edits.',
    // Info icon from Lucide
    svgPath: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 8v4m0 4h.01',
    colorClass: {
      text: 'text-info',
      bg: 'bg-info',
      border: 'border-info',
    },
  },
  'guarded': {
    displayName: 'Guarded',
    shortName: 'Guarded',
    description: 'Automatic execution; each action is screened and risky ones ask first.',
    // Shield-check icon from Lucide
    svgPath: 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z M9 12l2 2 4-4',
    colorClass: {
      text: 'text-success',
      bg: 'bg-success',
      border: 'border-success',
    },
  },
  'allow-all': {
    displayName: 'Execute',
    shortName: 'Execute',
    description: 'Automatic execution, no prompts.',
    // Repeat icon from Lucide (loop)
    svgPath: 'm17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
    colorClass: {
      text: 'text-accent',
      bg: 'bg-accent',
      border: 'border-accent',
    },
  },
};
