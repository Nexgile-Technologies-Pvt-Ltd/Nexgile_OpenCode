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
 * Action types (MSH-13): `command`; `prompt` and `verifier` (a model checks the
 * event, model-actions.ts); `agent` (an instruction to the running agent);
 * `http` and `mcp_tool` (network-actions.ts). The global file's `security`
 * settings limit http hooks and project model hooks.
 *
 * The per-hook files of `.nexgile/hooks/<id>.json` (types.ts) are OpenCode's
 * older format; MSH-20 moved them into this file once (migration.ts) and they
 * are no longer read.
 *
 * OpenCode extensions (➕, MSH-20; the Coding Agent ignores them):
 * - `name`: the hook's display name in the Hooks panel.
 * - `confirm` (Stop hooks): ask the user first, with options (E7-5).
 * - `newChat: true` (agent hooks): start a new chat with the prompt instead of
 *   handing the running agent an instruction.
 * - an `agent` hook on TaskStart, UserPromptSubmit, PreToolUse, PreCompact,
 *   PostCompact or Stop adds its prompt to the conversation (on Stop: a
 *   follow-up turn), as OpenCode's older agent action did; on the OpenCode
 *   events (`preTaskExecution`, `postTaskExecution`, `manual`) it goes to the
 *   spec task or a new chat.
 */

import { existsSync, statSync } from 'node:fs';
import { noteBrokenFile } from '../utils/broken-files.ts';
import { readFileSync } from '../utils/guarded-fs.ts';
import { join } from 'node:path';
import { CONFIG_DIR } from '../config/paths.ts';
import { stripJsonComments } from '../keybindings/format.ts';
import { CLAUDE_HOOK_EVENT_MAP, isClaudeHooksDocument, parseClaudeHooksObject } from './claude-format.ts';
import { getProjectNexgileDir } from '../nexgile-project/paths.ts';
import { FILE_HOOK_EVENTS, POST_TOOL_HOOK_EVENTS, resolveHookEventName, type HookEventName } from './events.ts';
import { isReservedHookEnvKey } from './contract.ts';
import { httpHookFieldProblem } from './network-actions.ts';
import { maxHookTimeoutMs } from './types.ts';
import { readProjectText } from '../agent/core/project-files.ts';

export { HOOK_TIMEOUT_MAX_GLOBAL_MS, HOOK_TIMEOUT_MAX_PROJECT_MS, maxHookTimeoutMs } from './types.ts';

/** Events the Coding Agent's agent hook (an instruction to the running agent) runs on. */
export const AGENT_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set([...FILE_HOOK_EVENTS, ...POST_TOOL_HOOK_EVENTS]);
/**
 * Events an OpenCode agent hook also runs on (➕, MSH-20): where OpenCode's
 * older agent action ran. Run by OpenCode's own hook runtime, not the engine.
 */
export const OPENCODE_AGENT_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  'TaskStart', 'UserPromptSubmit', 'PreToolUse', 'PreCompact', 'PostCompact', 'Stop',
  'preTaskExecution', 'postTaskExecution', 'manual',
]);
/** Most options an Agent Stop question offers. */
const MAX_CONFIRM_OPTIONS = 10;

export const HOOKS_JSON_FILE_NAME = 'hooks.json';
export const HOOKS_JSON_VERSION = 1;
/** Largest hooks.json worth reading (a project file arrives by `git clone`). */
export const HOOKS_JSON_MAX_BYTES = 1_048_576;
export const HOOKS_JSON_MAX_HOOKS = 64;
export const HOOK_TIMEOUT_DEFAULT_MS = 10_000;

export type HookFailureMode = 'block' | 'warn' | 'ignore';
export type HookEnforcement = 'advisory' | 'security';
/** Action types of the reference, all of which run here (MSH-13). */
export type HooksJsonActionType = 'command' | 'prompt' | 'agent' | 'verifier' | 'http' | 'mcp_tool';
export const HOOKS_JSON_RUNNABLE_TYPES: readonly HooksJsonActionType[] = ['command', 'prompt', 'agent', 'verifier', 'http', 'mcp_tool'];

/** Default timeouts of the model hooks: a model answers slower than a script (MSH-13). */
export const HOOK_PROMPT_TIMEOUT_DEFAULT_MS = 30_000;
export const HOOK_VERIFIER_TIMEOUT_DEFAULT_MS = 60_000;

/** Events a `prompt` or `verifier` hook may run on (MSH-13). */
export const MODEL_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  ...FILE_HOOK_EVENTS,
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionDenied',
  'ThreadCreated',
  'ThreadReported',
  'PreToolUse',
  'UserPromptSubmit',
  'UserPromptExpansion',
  'BeforeTaskComplete',
  'SubagentStop',
  'TeammateIdle',
  'TeamTaskCreated',
  'TeamTaskCompleted',
  'Stop',
  'PostToolBatch',
]);

/** Events no `http` or `mcp_tool` hook runs on: they run before a session can reach a network or a server. */
export const NETWORK_HOOK_EXCLUDED_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>(['WorktreeCreate', 'WorktreeRemove', 'Setup']);

/** The global file's `security` settings (MSH-13). Read from the global hooks.json only. */
export interface HooksJsonSecurity {
  /** When set, an http hook runs only if its url matches one of these (`*` matches anything). */
  allowedHttpHookUrls?: string[];
  /** When set, the only variables any http hook's headers may read. */
  httpHookAllowedEnvVars?: string[];
  /** `false` stops every project prompt, verifier and agent hook on this machine. */
  allowProjectModelHooks?: boolean;
  /** `false` stops every project hook on this machine, approved or not (MSH-17). */
  allowProjectHooks?: boolean;
}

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
  /** The action type as written, when it was an alias (`shell` for `command`, NAM-03). */
  typeAlias?: string;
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
  /** Instruction of an agent hook; question of a prompt or verifier hook. */
  prompt?: string;
  /** A prompt or verifier hook's model (a global hook's `apiConfigId`: a model id of the session's connection). */
  model?: string;
  /** Where an http hook posts. */
  url?: string;
  /** An http hook's headers; values may read the variables `allowedEnvVars` lists. */
  headers?: Record<string, string>;
  allowedEnvVars?: string[];
  /** An mcp_tool hook's server (an enabled source's slug) and tool. */
  server?: string;
  tool?: string;
  /** An mcp_tool hook's arguments; `${path}` reads the event's document. */
  input?: Record<string, unknown>;
  /** Removed after its first successful run (a skill's Claude Code hooks, MSH-16). */
  once?: boolean;
  /** OpenCode extension (MSH-20): the display name. */
  name?: string;
  /** OpenCode extension (MSH-20, E7-5): a Stop hook asks the user first. */
  confirm?: boolean | { message?: string; options?: Array<{ label: string; value: string }> };
  /** OpenCode extension (MSH-20): an agent hook starts a new chat instead of instructing the running agent. */
  newChat?: boolean;
  /** OpenCode extension (CLI-9): the Claude Code event it was written for, before it was taken over. It reads that document, and answers that way. */
  writtenFor?: string;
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
  /** The global file's `security` settings (MSH-13). */
  security?: HooksJsonSecurity;
  /** False when the file does not exist. */
  exists: boolean;
}

const HOOK_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const HOOK_KEYS = new Set([
  'id', 'event', 'description', 'enabled', 'type', 'command', 'args', 'cwd', 'env', 'timeoutMs',
  'matcher', 'enforcement', 'failureMode', 'passStdin', 'prompt', 'stdinFormat',
  'url', 'headers', 'allowedEnvVars', 'server', 'tool', 'input', 'apiConfigId',
  // OpenCode extensions (MSH-20)
  'name', 'confirm', 'newChat', 'writtenFor',
]);
/** The fields each action type reads, past the common ones. */
const TYPE_FIELDS: Record<HooksJsonActionType, readonly string[]> = {
  command: ['command', 'args', 'cwd', 'env'],
  prompt: ['prompt', 'apiConfigId'],
  verifier: ['prompt', 'apiConfigId'],
  agent: ['prompt'],
  http: ['url', 'headers', 'allowedEnvVars'],
  mcp_tool: ['server', 'tool', 'input'],
};
const TYPED_FIELDS = new Set(Object.values(TYPE_FIELDS).flat());
const SECURITY_KEYS = new Set(['allowedHttpHookUrls', 'httpHookAllowedEnvVars', 'allowProjectModelHooks', 'allowProjectHooks']);
const MATCHER_KEYS = new Set(['tools', 'excludeTools', 'paths', 'modes', 'subjects']);
const FILE_KEYS = new Set(['$schema', 'version', 'hooks', 'security']);
const CLAUDE_FILE_KEYS = new Set(['$schema', 'version', 'hooks', 'security', 'disableAllHooks']);
const ACTION_TYPES: readonly HooksJsonActionType[] = ['command', 'prompt', 'agent', 'verifier', 'http', 'mcp_tool'];
/**
 * Older action names accepted in `type` (NAM-03, epic table 1.4): OpenCode called a
 * command hook's action `shell`. It is read as `command`; the UI shows `command`.
 */
export const HOOK_ACTION_TYPE_ALIASES: Readonly<Record<string, HooksJsonActionType>> = { shell: 'command' };

/** `<config dir>/hooks.json` */
export function getGlobalHooksJsonPath(): string {
  return join(CONFIG_DIR, HOOKS_JSON_FILE_NAME);
}

/** `<projectRoot>/.nexgile/hooks.json` */
export function getProjectHooksJsonPath(projectRoot: string): string {
  return join(getProjectNexgileDir(projectRoot), HOOKS_JSON_FILE_NAME);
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
    else if (typeof raw.type === 'string' && Object.hasOwn(HOOK_ACTION_TYPE_ALIASES, raw.type)) type = HOOK_ACTION_TYPE_ALIASES[raw.type]!;
    else errors.push(`Unknown type "${String(raw.type)}"`);
  }
  if (!HOOKS_JSON_RUNNABLE_TYPES.includes(type)) errors.push(`Hooks of type "${type}" are not supported yet`);
  // A field of another action type is a mistake worth saying (`url` on a command hook)
  for (const key of Object.keys(raw)) {
    if (TYPED_FIELDS.has(key) && !TYPE_FIELDS[type].includes(key)) errors.push(`A ${type} hook takes no "${key}"`);
  }

  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > 500)) errors.push('"description" must be a string of at most 500 characters');
  // OpenCode extensions (MSH-20)
  if (raw.name !== undefined && (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 200)) errors.push('"name" must be a non-empty string of at most 200 characters');
  if (raw.writtenFor !== undefined && (typeof raw.writtenFor !== 'string' || !event || CLAUDE_HOOK_EVENT_MAP[raw.writtenFor] !== event)) {
    errors.push(`"writtenFor" must be the Claude Code event that "${String(raw.event)}" stands for`);
  }
  if (raw.newChat !== undefined) {
    if (typeof raw.newChat !== 'boolean') errors.push('"newChat" must be true or false');
    else if (type !== 'agent') errors.push('"newChat" is for agent hooks');
  }
  const confirm = parseConfirm(raw.confirm, errors);
  if (confirm !== undefined && resolveHookEventName(raw.event) !== 'Stop') errors.push('"confirm" is for Stop hooks');
  if (confirm !== undefined && type !== 'command' && type !== 'agent') errors.push('"confirm" is for command and agent hooks');
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') errors.push('"enabled" must be true or false');
  if (raw.passStdin !== undefined && typeof raw.passStdin !== 'boolean') errors.push('"passStdin" must be true or false');

  const command = raw.command;
  if (type === 'command') {
    if (typeof command !== 'string' || !command.trim()) errors.push('"command" is required for a command hook');
    else if (command.length > 1024) errors.push('"command" is longer than 1024 characters');
  } else if (type === 'prompt' || type === 'verifier' || type === 'agent') {
    if (typeof raw.prompt !== 'string' || !raw.prompt.trim()) errors.push(`"prompt" is required for ${type === 'agent' ? 'an' : 'a'} ${type} hook`);
    else if (raw.prompt.length > 20_000) errors.push('"prompt" is longer than 20000 characters');
  }

  // apiConfigId: a global prompt or verifier hook's model; a project file may not pick one
  let model: string | undefined;
  if (raw.apiConfigId !== undefined && TYPE_FIELDS[type].includes('apiConfigId')) {
    if (typeof raw.apiConfigId !== 'string' || !raw.apiConfigId.trim()) errors.push('"apiConfigId" must be a model id');
    else if (scope !== 'global') warnings.push('"apiConfigId" is a global-only option; this hook uses the model of Settings → AI → Model for prompt hooks');
    else model = raw.apiConfigId.trim();
  }

  let url: string | undefined;
  let headers: Record<string, string> | undefined;
  let allowedEnvVars: string[] | undefined;
  if (type === 'http') {
    if (typeof raw.url !== 'string' || !raw.url.trim()) errors.push('"url" is required for an http hook');
    else url = raw.url.trim();
    if (raw.headers !== undefined) {
      if (!isPlainObject(raw.headers) || !Object.values(raw.headers).every(value => typeof value === 'string')) errors.push('"headers" must be an object of strings');
      else headers = raw.headers as Record<string, string>;
    }
    allowedEnvVars = stringList(raw.allowedEnvVars, '"allowedEnvVars"', errors);
    if (url) {
      const problem = httpHookFieldProblem({ url, ...(headers ? { headers } : {}), ...(allowedEnvVars ? { allowedEnvVars } : {}) });
      if (problem) errors.push(`The http hook ${problem}`);
    }
  }

  let server: string | undefined;
  let tool: string | undefined;
  let input: Record<string, unknown> | undefined;
  if (type === 'mcp_tool') {
    if (typeof raw.server !== 'string' || !raw.server.trim()) errors.push('"server" is required for an mcp_tool hook');
    else server = raw.server.trim();
    if (typeof raw.tool !== 'string' || !raw.tool.trim()) errors.push('"tool" is required for an mcp_tool hook');
    else tool = raw.tool.trim();
    if (raw.input !== undefined) {
      if (!isPlainObject(raw.input)) errors.push('"input" must be an object');
      else input = raw.input;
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

  let timeoutMs = type === 'prompt' ? HOOK_PROMPT_TIMEOUT_DEFAULT_MS : type === 'verifier' ? HOOK_VERIFIER_TIMEOUT_DEFAULT_MS : HOOK_TIMEOUT_DEFAULT_MS;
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

  if (type === 'agent' && event && !AGENT_HOOK_EVENTS.has(event) && !OPENCODE_AGENT_HOOK_EVENTS.has(event)) {
    errors.push(`An agent hook runs on the file events, PostToolUse and PostToolUseFailure (and, in OpenCode, on TaskStart, UserPromptSubmit, PreToolUse, PreCompact, PostCompact, Stop, preTaskExecution, postTaskExecution and manual), not on ${event}`);
  }
  if ((type === 'prompt' || type === 'verifier') && event && !MODEL_HOOK_EVENTS.has(event)) {
    errors.push(`A ${type} hook cannot run on ${event}`);
  }
  if ((type === 'http' || type === 'mcp_tool') && event && NETWORK_HOOK_EXCLUDED_EVENTS.has(event)) {
    errors.push(`An ${type} hook cannot run on ${event}`);
  }

  if (errors.length > 0 || !id || !event) return { ok: false, ...(id ? { id } : {}), errors };

  const hook: HooksJsonHook = {
    id,
    event,
    ...(typeof raw.event === 'string' && raw.event !== event ? { eventAlias: raw.event } : {}),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    enabled: raw.enabled !== false,
    type,
    ...(typeof raw.type === 'string' && raw.type !== type ? { typeAlias: raw.type } : {}),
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
    ...(model ? { model } : {}),
    ...(url ? { url } : {}),
    ...(headers ? { headers } : {}),
    ...(allowedEnvVars ? { allowedEnvVars } : {}),
    ...(server ? { server } : {}),
    ...(tool ? { tool } : {}),
    ...(input ? { input } : {}),
    ...(typeof raw.name === 'string' ? { name: raw.name.trim() } : {}),
    ...(confirm !== undefined && confirm !== false ? { confirm } : {}),
    ...(raw.newChat === true ? { newChat: true } : {}),
    ...(typeof raw.writtenFor === 'string' ? { writtenFor: raw.writtenFor } : {}),
  };
  return { ok: true, hook, warnings };
}

/** `confirm` of a Stop hook (OpenCode extension): true, or a question with options. */
function parseConfirm(raw: unknown, errors: string[]): HooksJsonHook['confirm'] | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === 'boolean') return raw;
  if (!isPlainObject(raw)) {
    errors.push('"confirm" must be true, false or an object with "message" and "options"');
    return undefined;
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'message' && key !== 'options') errors.push(`Unknown field "confirm.${key}"`);
  }
  if (raw.message !== undefined && typeof raw.message !== 'string') errors.push('"confirm.message" must be a string');
  let options: Array<{ label: string; value: string }> | undefined;
  if (raw.options !== undefined) {
    const valid = Array.isArray(raw.options)
      && raw.options.length > 0
      && raw.options.length <= MAX_CONFIRM_OPTIONS
      && raw.options.every(option => isPlainObject(option)
        && typeof option.label === 'string' && option.label.trim()
        && typeof option.value === 'string' && option.value.trim()
        && Object.keys(option).every(key => key === 'label' || key === 'value'));
    if (!valid) errors.push(`"confirm.options" must be a list of 1 to ${MAX_CONFIRM_OPTIONS} { "label", "value" } objects`);
    else options = (raw.options as Array<{ label: string; value: string }>).map(option => ({ label: option.label.trim(), value: option.value.trim() }));
  }
  return { ...(typeof raw.message === 'string' ? { message: raw.message } : {}), ...(options ? { options } : {}) };
}

/**
 * A hook OpenCode's own runtime runs, not the hooks.json engine (MSH-20): a
 * Stop hook that asks first, and an agent hook on an event where the Coding
 * Agent has none (its prompt goes into the conversation, as before). An agent
 * hook with `newChat` is run by the engine, which starts the chat.
 */
export function isOpenCodeRuntimeHook(hook: Pick<HooksJsonHook, 'event' | 'type' | 'confirm' | 'newChat'>): boolean {
  if (hook.confirm) return true;
  return hook.type === 'agent' && !hook.newChat && !AGENT_HOOK_EVENTS.has(hook.event);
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
  if (raw.security !== undefined && scope === 'global') {
    const security = parseHooksJsonSecurity(raw.security, message => issue(message));
    if (security) result.security = security;
  }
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
    const { writtenFor } = parsed.hook;
    result.hooks.push({ scope, filePath, hook: parsed.hook, origin: { format: 'nexgile', ...(writtenFor ? { claudeEvent: writtenFor } : {}) } });
  });
  return result;
}

/** The global file's `security` object (MSH-13); `report` hears what is wrong with it. */
export function parseHooksJsonSecurity(raw: unknown, report: (message: string) => void): HooksJsonSecurity | undefined {
  if (!isPlainObject(raw)) {
    report('"security" must be an object');
    return undefined;
  }
  const errors: string[] = [];
  for (const key of Object.keys(raw)) {
    if (!SECURITY_KEYS.has(key)) errors.push(`Unknown field "security.${key}"`);
  }
  const security: HooksJsonSecurity = {};
  const urls = stringList(raw.allowedHttpHookUrls, '"security.allowedHttpHookUrls"', errors);
  if (urls) security.allowedHttpHookUrls = urls;
  const vars = stringList(raw.httpHookAllowedEnvVars, '"security.httpHookAllowedEnvVars"', errors);
  if (vars) security.httpHookAllowedEnvVars = vars;
  if (raw.allowProjectModelHooks !== undefined) {
    if (typeof raw.allowProjectModelHooks !== 'boolean') errors.push('"security.allowProjectModelHooks" must be true or false');
    else security.allowProjectModelHooks = raw.allowProjectModelHooks;
  }
  if (raw.allowProjectHooks !== undefined) {
    if (typeof raw.allowProjectHooks !== 'boolean') errors.push('"security.allowProjectHooks" must be true or false');
    else security.allowProjectHooks = raw.allowProjectHooks;
  }
  for (const message of errors) report(message);
  return security;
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
    raw = parseHooksJsonText(scope === 'project' ? readProjectText(filePath) : readFileSync(filePath, 'utf-8'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // The hooks that stop an agent do not run then: the person hears it also without the page of the hooks (#2305). That of a project belongs to its repository
    if (scope === 'global' && error instanceof SyntaxError) noteBrokenFile(filePath);
    return { hooks: [], exists: true, issues: [{ scope, filePath, level: 'error', message: `Not valid JSON: ${message}` }] };
  }
  return parseHooksJsonDocument(raw, scope, filePath);
}
