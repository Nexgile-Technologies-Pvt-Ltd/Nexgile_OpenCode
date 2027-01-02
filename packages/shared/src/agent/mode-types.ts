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
 * Available permission modes (internal storage keys), as in Claude Code and Cowork:
 *
 * | key            | Claude Code (setting)          | Cowork                 |
 * |----------------|--------------------------------|------------------------|
 * | `ask`          | Manual (`default`)             | Manually approve       |
 * | `accept-edits` | Edit automatically (`acceptEdits`) | (none)             |
 * | `safe`         | Plan (`plan`)                  | (none)                 |
 * | `guarded`      | Auto (`auto`)                  | Automatically approve  |
 * | `allow-all`    | Bypass permissions (`bypassPermissions`) | Skip all approvals |
 *
 * The keys are the app's stored values from before (Explore, Ask to Edit, Guarded, Execute), kept
 * so chats, automations and task specs saved earlier load unchanged.
 *
 * - Manual: reads and read-only commands in the session's folders run; edits, other commands,
 *   web fetches and searches and connector changes ask.
 * - Edit automatically: as Manual, plus file edits and the file commands `mkdir`, `touch`, `mv`,
 *   `cp` and `sed` inside the session's folders run without asking (deleting still asks).
 * - Plan: read-only; the agent explores and proposes a plan, and edits wait until it is approved.
 * - Auto: reads and edits inside the session's folders run; every other action is checked by a
 *   reviewer model first (`core/guarded-mode.ts`), which blocks what it judges unsafe; after 3
 *   blocks in a row or 20 in a chat it goes back to asking. The default for new sessions.
 * - Bypass permissions: everything runs without asking.
 * In every mode, permanently deleting files asks (as Cowork does), and deny rules refuse.
 */
export type PermissionMode = 'safe' | 'ask' | 'accept-edits' | 'guarded' | 'allow-all';

/**
 * Canonical mode names used in user-facing/session-state surfaces.
 */
export type PermissionModeCanonical = 'explore' | 'ask' | 'accept-edits' | 'guarded' | 'execute';

/** Every mode, strictest → loosest (what `clampPermissionMode` compares). */
export const PERMISSION_MODE_ORDER: PermissionMode[] = ['safe', 'ask', 'accept-edits', 'guarded', 'allow-all'];

/** The mode pickers' order (Claude Code's: Manual, Edit automatically, Plan, Auto, Bypass permissions). */
export const PERMISSION_MODE_PICKER_ORDER: PermissionMode[] = ['ask', 'accept-edits', 'safe', 'guarded', 'allow-all'];

/**
 * The SHIFT+TAB cycle when a workspace lists no modes of its own, in Claude Code's order:
 * Manual → Edit automatically → Plan → Auto. Bypass permissions is not in it by default (as in
 * Claude Code, where it joins the cycle only when enabled); it stays in the mode picker.
 */
export const DEFAULT_PERMISSION_MODES: PermissionMode[] = ['ask', 'accept-edits', 'safe', 'guarded'];

/** The mode new sessions start in unless the workspace sets another: Auto, as in Claude Code and Cowork. */
export const DEFAULT_NEW_SESSION_PERMISSION_MODE: PermissionMode = 'guarded';

/** Modes a picker offers, in {@link PERMISSION_MODE_PICKER_ORDER}. All five are always available. */
export function availablePermissionModes(): PermissionMode[] {
  return [...PERMISSION_MODE_PICKER_ORDER];
}

/** The lists that every workspace got before Edit automatically existed: with Auto, and from the time before Auto. */
const OLD_DEFAULT_CYCLES: readonly (readonly PermissionMode[])[] = [['safe', 'ask', 'guarded', 'allow-all'], ['safe', 'ask', 'allow-all']];

/** Whether a workspace's SHIFT+TAB list is one that it got by itself once. Nobody chose it, so it stands for the default cycle. */
export function isOldDefaultCycle(modes: readonly PermissionMode[]): boolean {
  return OLD_DEFAULT_CYCLES.some(cycle => cycle.length === modes.length && cycle.every(mode => modes.includes(mode)));
}

/** The modes a SHIFT+TAB cycle goes through, in Claude Code's order. */
export function permissionModeCycle(enabledModes?: readonly PermissionMode[]): PermissionMode[] {
  const listed = enabledModes && enabledModes.length >= 2 ? enabledModes : DEFAULT_PERMISSION_MODES;
  const cycle = ['ask', 'accept-edits', 'safe', 'allow-all', 'guarded'] as PermissionMode[];
  return cycle.filter(mode => listed.includes(mode));
}

/**
 * Modes that run tool calls without Manual-mode prompts: Bypass permissions, and Auto (whose
 * prompts come from its reviewer, `core/guarded-mode.ts`).
 */
export function isAutonomousPermissionMode(mode: PermissionMode): boolean {
  return mode === 'allow-all' || mode === 'guarded';
}

/** Modes that prompt as Manual does (Edit automatically is Manual with file edits approved). */
export function isManualPermissionMode(mode: PermissionMode): boolean {
  return mode === 'ask' || mode === 'accept-edits';
}

/**
 * Mode to run an approved plan in when leaving Plan (Claude Code's plan approval): "Yes, and use
 * auto mode" → Auto, "Yes, manually approve edits" → Manual. Without a choice, Auto.
 */
export function planExecutionMode(_previous: PermissionMode | undefined, choice: 'auto' | 'manual' = 'auto'): PermissionMode {
  return choice === 'manual' ? 'ask' : 'guarded';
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
  'accept-edits': 'accept-edits',
  guarded: 'guarded',
  'allow-all': 'execute',
};

/**
 * Canonical -> internal mapping.
 */
export const CANONICAL_TO_PERMISSION_MODE: Record<PermissionModeCanonical, PermissionMode> = {
  explore: 'safe',
  ask: 'ask',
  'accept-edits': 'accept-edits',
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

  // Claude Code's and Cowork's names (settings values and UI labels)
  if (normalized === 'manual' || normalized === 'default' || normalized === 'manually approve') return 'ask';
  if (normalized === 'accept-edits' || normalized === 'acceptedits' || normalized === 'accept_edits' || normalized === 'edit automatically') return 'accept-edits';
  if (normalized === 'plan') return 'safe';
  if (normalized === 'auto' || normalized === 'automatically approve') return 'guarded';
  if (normalized === 'bypass' || normalized === 'bypasspermissions' || normalized === 'bypass permissions' || normalized === 'skip all approvals') return 'allow-all';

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

/**
 * What a rule is about: a shell command, a file write, a connector (MCP or API) tool, a web fetch
 * by domain (`web`, Claude Code's `WebFetch(domain:…)`), or any tool by name.
 */
export const PERMISSION_RULE_CAPABILITIES = ['shell', 'file_write', 'mcp', 'api', 'web', 'tool'] as const;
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
  /** The source whose permissions.json holds the rule: it is about that source's API only. */
  source?: string;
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
  /** It is the beginning of a command that somebody named for one thread (AUT-6): so many words are theirs, and each word behind them is looked at. */
  named?: number;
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
  /** Plain words of a workspace's or source's permissions.json, each a whole word of a tool's own name; `source`: of this source only. */
  readOnlyMcpWords?: Array<{ word: string; source?: string }>;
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
 * The actual patterns are loaded from ~/.nexgile-opencode/permissions/default.json
 * at runtime by PermissionsConfigCache. This fallback ensures the app works
 * even if the JSON file is missing or invalid.
 *
 * To customize allowed commands, edit ~/.nexgile-opencode/permissions/default.json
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
  displayName: 'Plan',
  shortcutHint: 'SHIFT+TAB',
};

/**
 * What Plan mode lets a shell command do (`validateBashCommand`, agent/bash-validator.ts, with the
 * read-only patterns of permissions/default.json) without asking: each command read-only, no
 * expansions, no environment assignment, no background job, no redirect but to /dev/null; any
 * other command asks the person (as in Claude Code's plan mode; refused where nobody can answer).
 * Untold, an agent probing its shell wrote `echo "$SHELL"`, `echo $(uname -a)` and `bash --version`,
 * and all three were blocked. The system prompt's Plan rules carry it, and `<session_state>` repeats it each turn in
 * Plan (mode-manager.ts `formatSessionState`): told only in the system prompt, the agent still wrote
 * `$SHELL` and `$0` on its first try.
 */
export const PLAN_MODE_COMMANDS_RULE = 'Shell commands run without asking when on the read-only list (`ls`, `cat`, `grep`, `find`, `git log`, `uname`, `printenv`…; not `bash --version` or `git --version`) with no `$VAR`, `${…}`, `$(…)`, backticks, `VAR=value`, `&` or redirect other than to `/dev/null`: write values literally, and read a variable with `printenv NAME` (not `echo $SHELL`). Any other command asks the person first.';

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
    displayName: 'Plan',
    shortName: 'Plan',
    description: 'Read-only: explores and proposes a plan; edits wait until you approve it.',
    // Compass icon from Lucide
    svgPath: 'M16.24 7.76l-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z',
    colorClass: {
      text: 'text-foreground/60',
      bg: 'bg-foreground/60',
      border: 'border-foreground/60',
    },
  },
  'ask': {
    displayName: 'Manual',
    shortName: 'Manual',
    description: 'Asks before edits, commands and other changes. Reads run freely.',
    // Info icon from Lucide
    svgPath: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 8v4m0 4h.01',
    colorClass: {
      text: 'text-info',
      bg: 'bg-info',
      border: 'border-info',
    },
  },
  'accept-edits': {
    displayName: 'Edit automatically',
    shortName: 'Edit automatically',
    description: 'Accepts file edits and file commands in your folders; asks before other commands.',
    // Pencil icon from Lucide
    svgPath: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z M15 5l4 4',
    colorClass: {
      text: 'text-info',
      bg: 'bg-info',
      border: 'border-info',
    },
  },
  'guarded': {
    displayName: 'Auto',
    shortName: 'Auto',
    description: 'A reviewer model checks each action and blocks unsafe ones; reads and edits in your folders just run.',
    // Shield-check icon from Lucide
    svgPath: 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z M9 12l2 2 4-4',
    colorClass: {
      text: 'text-success',
      bg: 'bg-success',
      border: 'border-success',
    },
  },
  'allow-all': {
    displayName: 'Bypass permissions',
    shortName: 'Bypass permissions',
    description: 'Runs everything without asking, except permanently deleting files.',
    // Repeat icon from Lucide (loop)
    svgPath: 'm17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
    colorClass: {
      text: 'text-accent',
      bg: 'bg-accent',
      border: 'border-accent',
    },
  },
};
