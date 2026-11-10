/**
 * `hooks.json` (MSH-12): the Coding Agent's hook file, global and per project.
 *
 *   <config dir>/hooks.json            (scope "global": always runs)
 *   <projectRoot>/.nexgile/hooks.json  (scope "project": runs only in a trusted folder)
 *
 * JSONC (comments and trailing commas allowed), `version: 1`, `hooks: [...]`,
 * at most 64 hooks per file. Each hook has `id`, `event` (an event name of
 * events.ts, or an alias), and for a command hook `command` + `args` (argv:
 * never run through a shell). One invalid hook is reported and skipped; the
 * rest of the file still loads.
 *
 * The per-hook files of `.nexgile/hooks/<id>.json` (types.ts, storage.ts) are
 * OpenCode's older format; MSH-20 moves them into this file once.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_DIR } from '../config/paths.ts';
import { stripJsonComments } from '../keybindings/format.ts';
import { isClaudeHooksDocument, parseClaudeHooksObject } from './claude-format.ts';
import { getProjectNexgileDir } from '../nexgile-project/paths.ts';
import { FILE_HOOK_EVENTS, POST_TOOL_HOOK_EVENTS, resolveHookEventName, type HookEventName } from './events.ts';
import { isReservedHookEnvKey } from './contract.ts';

/** Events an agent hook (an instruction to the running agent) may run on. */
const AGENT_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set([...FILE_HOOK_EVENTS, ...POST_TOOL_HOOK_EVENTS]);

export const HOOKS_JSON_FILE_NAME = 'hooks.json';
export const HOOKS_JSON_VERSION = 1;
/** Largest hooks.json worth reading (a project file arrives by `git clone`). */
export const HOOKS_JSON_MAX_BYTES = 1_048_576;
export const HOOKS_JSON_MAX_HOOKS = 64;
export const HOOK_TIMEOUT_DEFAULT_MS = 10_000;
export const HOOK_TIMEOUT_MAX_PROJECT_MS = 120_000;
export const HOOK_TIMEOUT_MAX_GLOBAL_MS = 600_000;

export type HookFailureMode = 'block' | 'warn' | 'ignore';
export type HookEnforcement = 'advisory' | 'security';
/** Action types of the reference. `command` and `agent` run here; the others are MSH-13. */
export type HooksJsonActionType = 'command' | 'prompt' | 'agent' | 'verifier' | 'http' | 'mcp_tool';
export const HOOKS_JSON_RUNNABLE_TYPES: readonly HooksJsonActionType[] = ['command', 'agent'];

/** Where a hook comes from. Claude Code and plugin hooks are added by MSH-16 / COW-01. */
export type HooksJsonScope = 'global' | 'project';

export interface HooksJsonMatcher {
  tools?: string[];
  excludeTools?: string[];
  paths?: string[];
  modes?: string[];
  subjects?: string[];
}

/** One hook of a hooks.json file, validated, defaults applied. */
export interface HooksJsonHook {
  id: string;
  event: HookEventName;
  /** The name as written, when it was an alias (`agentStop` for `Stop`). */
  eventAlias?: string;
  description?: string;
  enabled: boolean;
  type: HooksJsonActionType;
  /** Executable of a command hook. */
  command?: string;
  args: string[];
  /** Working directory, relative to the project root (or absolute). */
  cwd?: string;
  /** Extra environment variables, literal values. */
  env: Record<string, string>;
  /** Clamped to the scope's maximum. */
  timeoutMs: number;
  matcher: HooksJsonMatcher;
  enforcement: HookEnforcement;
  /** Effective: `block` for a security hook unless set, otherwise `warn`. */
  failureMode: HookFailureMode;
  passStdin: boolean;
  /** Instruction of an agent hook. */
  prompt?: string;
  /** Removed after its first successful run (a skill's Claude Code hooks, MSH-16). */
  once?: boolean;
}

/** Who wrote a hook, for display and for Claude Code's vocabulary (MSH-16). */
export interface HookOrigin {
  format: 'nexgile' | 'claude';
  /** The Claude Code event a translated hook was written for. */
  claudeEvent?: string;
  /** Plugin the hook belongs to (COW-01). */
  plugin?: string;
  /** Skill whose front matter declared it (MSH-16). */
  skill?: string;
  /** A Claude Code command without `args`, run through a shell as written (MSH-16). */
  shellForm?: boolean;
  /** The plugin's folder: `${CLAUDE_PLUGIN_ROOT}` (COW-01). */
  pluginRoot?: string;
}

export interface LoadedHooksJsonHook {
  scope: HooksJsonScope;
  filePath: string;
  hook: HooksJsonHook;
  origin: HookOrigin;
  /** A project hook of a folder the user has not trusted: listed, never run. */
  untrusted?: boolean;
  /** Read before each run: false stops the hook (a plugin the user disabled, COW-01). */
  isActive?: () => boolean;
}

export interface HooksJsonIssue {
  scope: HooksJsonScope;
  filePath: string;
  level: 'error' | 'warning';
  hookId?: string;
  message: string;
}

export interface HooksJsonFileResult {
  hooks: LoadedHooksJsonHook[];
  issues: HooksJsonIssue[];
  /** False when the file does not exist. */
  exists: boolean;
}

const HOOK_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const HOOK_KEYS = new Set([
  'id', 'event', 'description', 'enabled', 'type', 'command', 'args', 'cwd', 'env', 'timeoutMs',
  'matcher', 'enforcement', 'failureMode', 'passStdin', 'prompt', 'stdinFormat',
]);
const MATCHER_KEYS = new Set(['tools', 'excludeTools', 'paths', 'modes', 'subjects']);
const FILE_KEYS = new Set(['$schema', 'version', 'hooks', 'security']);
const CLAUDE_FILE_KEYS = new Set(['$schema', 'version', 'hooks', 'security', 'disableAllHooks']);
const ACTION_TYPES: readonly HooksJsonActionType[] = ['command', 'prompt', 'agent', 'verifier', 'http', 'mcp_tool'];

/** `<config dir>/hooks.json` */
export function getGlobalHooksJsonPath(): string {
  return join(CONFIG_DIR, HOOKS_JSON_FILE_NAME);
}

/** `<projectRoot>/.nexgile/hooks.json` */
export function getProjectHooksJsonPath(projectRoot: string): string {
  return join(getProjectNexgileDir(projectRoot), HOOKS_JSON_FILE_NAME);
}

export function maxHookTimeoutMs(scope: HooksJsonScope): number {
  return scope === 'global' ? HOOK_TIMEOUT_MAX_GLOBAL_MS : HOOK_TIMEOUT_MAX_PROJECT_MS;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, field: string, errors: string[]): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && item.length > 0)) {
    errors.push(`${field} must be a list of non-empty strings`);
    return undefined;
  }
  return value as string[];
}

/** Parse the text of a hooks.json file (JSONC). Throws with a readable message when it is not JSON. */
export function parseHooksJsonText(text: string): unknown {
  const cleaned = stripJsonComments(text.replace(/^﻿/, ''));
  return cleaned.trim() ? JSON.parse(cleaned) : {};
}

/**
 * Validate one hook object. Returns the hook, or the reasons it does not load.
 * `scope` decides the timeout ceiling and whether `enforcement: "security"` counts.
 */
export function parseHooksJsonHook(
  raw: unknown,
  scope: HooksJsonScope,
): { ok: true; hook: HooksJsonHook; warnings: string[] } | { ok: false; id?: string; errors: string[] } {
  if (!isPlainObject(raw)) return { ok: false, errors: ['A hook must be a JSON object'] };
  const errors: string[] = [];
  const warnings: string[] = [];
  const id = typeof raw.id === 'string' ? raw.id : undefined;

  for (const key of Object.keys(raw)) {
    if (!HOOK_KEYS.has(key)) errors.push(`Unknown field "${key}"`);
  }
  if (!id) errors.push('"id" is required');
  else if (id.length > 64 || !HOOK_ID_PATTERN.test(id)) errors.push(`"id" must be lowercase letters, digits, ".", "_" or "-" (at most 64): "${id}"`);

  const event = resolveHookEventName(raw.event);
  if (raw.event === undefined) errors.push('"event" is required');
  else if (!event) errors.push(`Unknown event "${String(raw.event)}"`);

  let type: HooksJsonActionType = 'command';
  if (raw.type !== undefined) {
    if (typeof raw.type === 'string' && (ACTION_TYPES as readonly string[]).includes(raw.type)) type = raw.type as HooksJsonActionType;
    else errors.push(`Unknown type "${String(raw.type)}"`);
  }
  if (!HOOKS_JSON_RUNNABLE_TYPES.includes(type)) errors.push(`Hooks of type "${type}" are not supported yet`);

  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > 500)) errors.push('"description" must be a string of at most 500 characters');
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') errors.push('"enabled" must be true or false');
  if (raw.passStdin !== undefined && typeof raw.passStdin !== 'boolean') errors.push('"passStdin" must be true or false');

  const command = raw.command;
  if (type === 'command') {
    if (typeof command !== 'string' || !command.trim()) errors.push('"command" is required for a command hook');
    else if (command.length > 1024) errors.push('"command" is longer than 1024 characters');
    if (raw.prompt !== undefined) errors.push('A command hook takes no "prompt"');
  } else {
    if (typeof raw.prompt !== 'string' || !raw.prompt.trim()) errors.push(`"prompt" is required for a ${type} hook`);
    for (const key of ['command', 'args', 'cwd', 'env'] as const) {
      if (raw[key] !== undefined) errors.push(`A ${type} hook takes no "${key}"`);
    }
  }

  let args: string[] = [];
  if (raw.args !== undefined) {
    if (!Array.isArray(raw.args) || !raw.args.every(arg => typeof arg === 'string')) errors.push('"args" must be a list of strings');
    else if (raw.args.length > 64) errors.push('"args" may hold at most 64 arguments');
    else args = raw.args as string[];
  }
  if (raw.cwd !== undefined && typeof raw.cwd !== 'string') errors.push('"cwd" must be a string');

  const env: Record<string, string> = {};
  if (raw.env !== undefined) {
    if (!isPlainObject(raw.env)) errors.push('"env" must be an object of strings');
    else {
      for (const [key, value] of Object.entries(raw.env)) {
        if (typeof value !== 'string') errors.push(`"env.${key}" must be a string`);
        else if (isReservedHookEnvKey(key)) errors.push(`"env.${key}" cannot be set by a hook`);
        else env[key] = value;
      }
    }
  }

  let timeoutMs = HOOK_TIMEOUT_DEFAULT_MS;
  if (raw.timeoutMs !== undefined) {
    if (typeof raw.timeoutMs !== 'number' || !Number.isFinite(raw.timeoutMs) || raw.timeoutMs <= 0) errors.push('"timeoutMs" must be a positive number');
    else timeoutMs = Math.round(raw.timeoutMs);
  }
  const ceiling = maxHookTimeoutMs(scope);
  if (timeoutMs > ceiling) {
    warnings.push(`"timeoutMs" ${timeoutMs} is over the ${scope} limit; ${ceiling} ms is used`);
    timeoutMs = ceiling;
  }

  const matcher: HooksJsonMatcher = {};
  if (raw.matcher !== undefined) {
    if (!isPlainObject(raw.matcher)) errors.push('"matcher" must be an object');
    else {
      for (const key of Object.keys(raw.matcher)) {
        if (!MATCHER_KEYS.has(key)) errors.push(`Unknown matcher field "${key}"`);
      }
      for (const key of MATCHER_KEYS) {
        const list = stringList(raw.matcher[key], `"matcher.${key}"`, errors);
        if (list) matcher[key as keyof HooksJsonMatcher] = list;
      }
    }
  }

  let enforcement: HookEnforcement = 'advisory';
  if (raw.enforcement !== undefined) {
    if (raw.enforcement === 'advisory' || raw.enforcement === 'security') enforcement = raw.enforcement;
    else errors.push(`"enforcement" must be "advisory" or "security"`);
  }
  if (enforcement === 'security' && scope !== 'global') {
    warnings.push('"enforcement": "security" is a global-only option; this hook is advisory');
    enforcement = 'advisory';
  }

  let failureMode: HookFailureMode = enforcement === 'security' ? 'block' : 'warn';
  if (raw.failureMode !== undefined) {
    if (raw.failureMode === 'block' || raw.failureMode === 'warn' || raw.failureMode === 'ignore') failureMode = raw.failureMode;
    else errors.push('"failureMode" must be "block", "warn" or "ignore"');
  }

  if (type === 'agent' && event && !AGENT_HOOK_EVENTS.has(event)) {
    errors.push(`An agent hook runs on the file events, PostToolUse and PostToolUseFailure only, not on ${event}`);
  }

  if (errors.length > 0 || !id || !event) return { ok: false, ...(id ? { id } : {}), errors };

  const hook: HooksJsonHook = {
    id,
    event,
    ...(typeof raw.event === 'string' && raw.event !== event ? { eventAlias: raw.event } : {}),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    enabled: raw.enabled !== false,
    type,
    ...(type === 'command' ? { command: (command as string).trim() } : {}),
    args,
    ...(typeof raw.cwd === 'string' && raw.cwd.trim() ? { cwd: raw.cwd.trim() } : {}),
    env,
    timeoutMs,
    matcher,
    enforcement,
    failureMode,
    passStdin: raw.passStdin !== false,
    ...(typeof raw.prompt === 'string' ? { prompt: raw.prompt } : {}),
  };
  return { ok: true, hook, warnings };
}

/** Validate a whole hooks.json document (already parsed). */
export function parseHooksJsonDocument(raw: unknown, scope: HooksJsonScope, filePath: string): HooksJsonFileResult {
  const result: HooksJsonFileResult = { hooks: [], issues: [], exists: true };
  const issue = (message: string, level: HooksJsonIssue['level'] = 'error', hookId?: string) =>
    result.issues.push({ scope, filePath, level, message, ...(hookId ? { hookId } : {}) });

  if (!isPlainObject(raw)) {
    issue('hooks.json must contain a JSON object');
    return result;
  }
  // Claude Code's shape (MSH-16): `hooks` is an object keyed by event; `version` is optional
  if (isClaudeHooksDocument(raw)) {
    for (const key of Object.keys(raw)) {
      if (!CLAUDE_FILE_KEYS.has(key)) issue(`Unknown top-level field "${key}"`, 'warning');
    }
    if (raw.security !== undefined && scope !== 'global') issue('"security" is read from the global hooks file only; ignored here', 'warning');
    const claude = parseClaudeHooksObject(raw, { scope, filePath });
    result.hooks.push(...claude.hooks.slice(0, HOOKS_JSON_MAX_HOOKS));
    if (claude.hooks.length > HOOKS_JSON_MAX_HOOKS) issue(`More than ${HOOKS_JSON_MAX_HOOKS} hooks: the rest are not loaded`);
    result.issues.push(...claude.issues);
    return result;
  }
  for (const key of Object.keys(raw)) {
    if (!FILE_KEYS.has(key)) issue(`Unknown top-level field "${key}"`);
  }
  if (raw.version !== undefined && raw.version !== HOOKS_JSON_VERSION) {
    issue(`Unsupported version ${JSON.stringify(raw.version)} (expected ${HOOKS_JSON_VERSION}); the file is not loaded`);
    return result;
  }
  if (raw.version === undefined) issue('"version": 1 is missing', 'warning');
  if (raw.security !== undefined && scope !== 'global') issue('"security" is read from the global hooks file only; ignored here', 'warning');
  if (raw.hooks === undefined) return result;
  if (!Array.isArray(raw.hooks)) {
    issue('"hooks" must be a list');
    return result;
  }

  const seen = new Set<string>();
  raw.hooks.forEach((entry, index) => {
    if (index >= HOOKS_JSON_MAX_HOOKS) {
      const id = isPlainObject(entry) && typeof entry.id === 'string' ? entry.id : undefined;
      issue(`More than ${HOOKS_JSON_MAX_HOOKS} hooks: hook ${index + 1} is not loaded`, 'error', id);
      return;
    }
    const parsed = parseHooksJsonHook(entry, scope);
    if (!parsed.ok) {
      for (const message of parsed.errors) issue(message, 'error', parsed.id ?? `#${index + 1}`);
      return;
    }
    if (seen.has(parsed.hook.id)) {
      issue(`Duplicate hook id "${parsed.hook.id}"`, 'error', parsed.hook.id);
      return;
    }
    seen.add(parsed.hook.id);
    for (const message of parsed.warnings) issue(message, 'warning', parsed.hook.id);
    result.hooks.push({ scope, filePath, hook: parsed.hook, origin: { format: 'nexgile' } });
  });
  return result;
}

/** Read and validate one hooks.json file. A missing file loads nothing and reports nothing. */
export function loadHooksJsonFile(filePath: string, scope: HooksJsonScope): HooksJsonFileResult {
  try {
    if (!existsSync(filePath)) return { hooks: [], issues: [], exists: false };
    const stats = statSync(filePath);
    if (!stats.isFile()) return { hooks: [], issues: [], exists: false };
    if (stats.size > HOOKS_JSON_MAX_BYTES) {
      return { hooks: [], exists: true, issues: [{ scope, filePath, level: 'error', message: `hooks.json is larger than ${HOOKS_JSON_MAX_BYTES} bytes; it is not loaded` }] };
    }
  } catch {
    return { hooks: [], issues: [], exists: false };
  }
  let raw: unknown;
  try {
    raw = parseHooksJsonText(readFileSync(filePath, 'utf-8'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { hooks: [], exists: true, issues: [{ scope, filePath, level: 'error', message: `Not valid JSON: ${message}` }] };
  }
  return parseHooksJsonDocument(raw, scope, filePath);
}
