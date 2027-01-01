/**
 * Hook runner: find the hooks an event fires, and run shell actions.
 *
 * The Hooks panel's hooks that do not run in the hooks.json engine come here:
 * the Run button (`manual`), spec task hooks (`preTaskExecution`,
 * `postTaskExecution`), a Stop hook that asks first, and a custom agent's
 * shell hooks. They follow the same contract as an event's hooks (MSH-14):
 *
 * - the environment is built from an allowlist (contract.ts `buildHookEnvWith`),
 *   never inherited, so the app's API keys and tokens never reach a hook; on
 *   top come the run's identity (`NEXGILE_HOOK_EVENT`, `NEXGILE_HOOK_ID`, …),
 *   the older NEXGILE_* event variables, and the hook's own `env`;
 * - the event's JSON payload is written to stdin (`version`, `event`,
 *   `hook_event_name`, `session` when there is one, `workspace`, plus the
 *   event's own keys), unless the hook sets `passStdin: false`.
 *
 * A hooks.json command hook runs as hooks.json says (`command` + `args`, no
 * shell); a shell action without one (a custom agent's) runs through the shell
 * (`$SHELL -c`, `/bin/sh` without one; `cmd.exe` on Windows). It runs in the
 * project root, or in the action's `cwd`. On timeout the whole process tree is
 * killed.
 *
 * Contract the triggers rely on (E7-2 …): `blocked` is true when the command
 * did not exit 0 (a non-zero exit, a timeout or a spawn failure). Blocking
 * triggers (promptSubmit, preToolUse) stop on it; others just record it.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from '../utils/guarded-fs.ts';
import { isAbsolute, resolve } from 'node:path';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { buildHookEnvWith } from './contract.ts';
import { sessionSecretMask } from '../agent/secret-output.ts';
import { runHookCommand, serializeHookPayload, substituteFilePath, type HookCommandResult, type HookCommandSpec } from './engine.ts';
import { hookRelativePath, matchesHookMatcher } from './matcher.ts';
import { clampHookTimeout } from './schema.ts';
import { loadRunnableHooks } from './storage.ts';
import {
  HOOK_TRIGGER_EVENT_NAMES,
  canHookTriggerBlock,
  type HookDefinition,
  type HookMatchContext,
  type HookRunContext,
  type HookRunRecord,
  type HookShellResult,
  type HookTrigger,
  type LoadedHook,
} from './types.ts';

/** Cap for captured stdout/stderr, each. */
export const HOOK_OUTPUT_MAX_BYTES = 16 * 1024;
/** Cap for large env values (prompt, tool input). */
const ENV_VALUE_MAX_LENGTH = 32 * 1024;

/**
 * Enabled hooks (project, then global) for a trigger whose matcher matches the
 * event. Invalid hook files are skipped (the Hooks panel shows why).
 */
export function findHooksForTrigger(projectRoot: string, trigger: HookTrigger, context: HookMatchContext = {}): LoadedHook[] {
  const hooks = loadRunnableHooks(projectRoot);
  return hooks.filter(({ hook }) =>
    hook.enabled
    && hook.trigger === trigger
    && matchesHookMatcher(hook, { ...context, projectRoot: context.projectRoot ?? projectRoot }),
  );
}

function capEnv(value: string): string {
  return value.length > ENV_VALUE_MAX_LENGTH ? value.slice(0, ENV_VALUE_MAX_LENGTH) : value;
}

/** NEXGILE_* variables describing the event, for the hook's command. */
export function buildHookEnv(hook: HookDefinition, ctx: HookRunContext): Record<string, string> {
  const env: Record<string, string> = {
    NEXGILE_HOOK_NAME: hook.name,
    NEXGILE_HOOK_TRIGGER: ctx.trigger ?? hook.trigger,
    NEXGILE_PROJECT_ROOT: ctx.projectRoot,
  };
  if (ctx.hookId) env.NEXGILE_HOOK_ID = ctx.hookId;
  if (ctx.sessionId) env.NEXGILE_SESSION_ID = ctx.sessionId;
  if (ctx.workspaceId) env.NEXGILE_WORKSPACE_ID = ctx.workspaceId;
  if (ctx.workspaceRootPath) env.NEXGILE_WORKSPACE_PATH = ctx.workspaceRootPath;
  if (ctx.filePath) {
    env.NEXGILE_FILE_PATH = isAbsolute(ctx.filePath) ? ctx.filePath : resolve(ctx.projectRoot, ctx.filePath);
  }
  if (ctx.toolName) env.NEXGILE_TOOL_NAME = ctx.toolName;
  if (ctx.toolInput !== undefined) {
    try {
      env.NEXGILE_TOOL_INPUT = capEnv(JSON.stringify(ctx.toolInput));
    } catch {
      // unserialisable input is left out
    }
  }
  if (ctx.prompt !== undefined) env.NEXGILE_PROMPT = capEnv(ctx.prompt);
  for (const [key, value] of Object.entries(ctx.extraEnv ?? {})) {
    if (key.startsWith('NEXGILE_')) env[key] = value;
  }
  return env;
}

/** Resolve the action's working directory (relative to the project root). */
export function resolveHookCwd(projectRoot: string, cwd?: string): string {
  if (!cwd) return projectRoot;
  return isAbsolute(cwd) ? cwd : resolve(projectRoot, cwd);
}

/** The hooks.json event a run is for: the context's, else the trigger's (`agentStop` → `Stop`). */
export function hookRunEventName(hook: HookDefinition, ctx: HookRunContext): string {
  if (ctx.event) return ctx.event;
  const trigger = ctx.trigger ?? hook.trigger;
  return HOOK_TRIGGER_EVENT_NAMES[trigger] ?? trigger;
}

const FILE_TRIGGER_CHANGES: Partial<Record<HookTrigger, string>> = { fileCreate: 'create', fileSave: 'save', fileDelete: 'delete' };

/**
 * The event's own payload keys for a run: what the context knows (the prompt,
 * the tool call, the file, …) in the shape the hooks.json events use, then the
 * caller's `fields`.
 */
function hookRunFields(hook: HookDefinition, ctx: HookRunContext): Record<string, unknown> {
  const trigger = ctx.trigger ?? hook.trigger;
  const fields: Record<string, unknown> = {};
  if (ctx.prompt !== undefined) fields.prompt = { text: ctx.prompt, images: 0 };
  if (ctx.toolName) fields.tool = { kind: 'tool_use', name: ctx.toolName, arguments: ctx.toolInput ?? {} };
  if (ctx.filePath) {
    const absolutePath = isAbsolute(ctx.filePath) ? ctx.filePath : resolve(ctx.projectRoot, ctx.filePath);
    fields.file = { path: hookRelativePath(absolutePath, ctx.projectRoot), absolutePath, ...(FILE_TRIGGER_CHANGES[trigger] ? { change: FILE_TRIGGER_CHANGES[trigger] } : {}) };
  }
  if (trigger === 'agentStop') fields.stop = { reason: 'completion' };
  if (trigger === 'sessionStart') fields.start = { reason: 'new' };
  return { ...fields, ...ctx.fields };
}

function isTrustedFolder(projectRoot: string): boolean {
  try {
    return isFolderTrusted(projectRoot);
  } catch {
    return false;
  }
}

/** The JSON document a run writes to stdin: the envelope of the hooks.json events, plus the event's keys. */
export function buildHookRunPayload(hook: HookDefinition, ctx: HookRunContext): Record<string, unknown> {
  const event = hookRunEventName(hook, ctx);
  return {
    version: 1,
    event,
    hook_event_name: event,
    ...(ctx.sessionId
      ? { session: { taskId: ctx.sessionId, rootTaskId: ctx.sessionId, isSubtask: false, mode: 'default' } }
      : {}),
    workspace: { root: ctx.projectRoot, scopeTrust: isTrustedFolder(ctx.projectRoot) ? 'trusted' : 'untrusted' },
    ...hookRunFields(hook, ctx),
  };
}

/**
 * The whole environment of a run (MSH-14): the allowlist of the hooks.json
 * contract, the run's identity variables, the older NEXGILE_* event variables,
 * then the hook's own `env`. Nothing else of the app's environment.
 */
export function buildHookRunEnv(
  hook: HookDefinition,
  ctx: HookRunContext,
  options: { sourceEnv?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {},
): Record<string, string> {
  const identity: Record<string, string> = {
    ...buildHookEnv(hook, ctx),
    NEXGILE_HOOK_EVENT: hookRunEventName(hook, ctx),
    ...(ctx.hookId ? { NEXGILE_HOOK_ID: ctx.hookId } : {}),
    ...(ctx.scope ? { NEXGILE_HOOK_SCOPE: ctx.scope } : {}),
    ...(ctx.sessionId ? { NEXGILE_HOOK_TASK_ID: ctx.sessionId } : {}),
    // A process started by a hook runs no hooks of its own
    NEXGILE_HOOK_DEPTH: '1',
    NEXGILE_WORKSPACE_ROOT: ctx.projectRoot,
    CLAUDE_PROJECT_DIR: ctx.projectRoot,
  };
  return buildHookEnvWith(identity, ctx.entry?.env, { projectRoot: ctx.projectRoot, ...options });
}

/** The shell a shell action runs through, as argv. */
function shellCommand(command: string, env: Record<string, string>): { command: string; args: string[] } {
  if (process.platform === 'win32') {
    const comspec = env.COMSPEC ?? env.ComSpec ?? process.env.ComSpec ?? process.env.COMSPEC ?? 'cmd.exe';
    return { command: comspec, args: ['/d', '/s', '/c', command] };
  }
  const shell = process.env.SHELL;
  return { command: shell && existsSync(shell) ? shell : '/bin/sh', args: ['-c', command] };
}

function capOutput(text: string): string {
  return text.length > HOOK_OUTPUT_MAX_BYTES ? text.slice(0, HOOK_OUTPUT_MAX_BYTES) : text;
}

/**
 * Run a hook's shell action. Never throws for a failing command: every
 * outcome is folded into the result.
 */
export async function runShellHookAction(hook: HookDefinition, ctx: HookRunContext): Promise<HookShellResult> {
  if (hook.action.type !== 'shell') {
    throw new TypeError(`Hook "${hook.name}" has a ${hook.action.type} action, not a shell action`);
  }
  // A hooks.json command hook runs its own command and arguments, no shell (hooks.json contract)
  const entry = ctx.entry?.type === 'command' && ctx.entry.command ? ctx.entry : undefined;
  const cwd = resolveHookCwd(ctx.projectRoot, entry ? entry.cwd : hook.action.cwd);

  let cwdOk = false;
  try {
    cwdOk = existsSync(cwd) && statSync(cwd).isDirectory();
  } catch {
    cwdOk = false;
  }
  if (!cwdOk) {
    return { exitCode: null, stdout: '', stderr: `Working directory not found: ${cwd}`, timedOut: false, durationMs: 0, blocked: true };
  }

  const timeoutMs = clampHookTimeout(hook.timeout) * 1000;
  const env = buildHookRunEnv(hook, ctx);
  const filePath = ctx.filePath ? (isAbsolute(ctx.filePath) ? ctx.filePath : resolve(ctx.projectRoot, ctx.filePath)) : undefined;
  const argv = entry
    ? { command: entry.command!, args: substituteFilePath(entry.args, filePath) }
    : shellCommand(hook.action.command, env);
  const passStdin = entry ? entry.passStdin !== false : true;
  const spec: HookCommandSpec = {
    ...argv,
    cwd,
    env,
    ...(passStdin ? { stdin: serializeHookPayload(buildHookRunPayload(hook, ctx)) } : {}),
    timeoutMs,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  };
  let result: HookCommandResult;
  try {
    result = await runHookCommand(spec);
  } catch (error) {
    result = { exitCode: null, stdout: '', stderr: '', timedOut: false, aborted: false, error: error instanceof Error ? error.message : String(error), durationMs: 0 };
  }
  let stderr = capOutput(result.stderr).trim();
  if (result.error) stderr = `${stderr}\n${result.error}`.trim();
  if (result.timedOut) stderr = `${stderr}\nTimed out after ${timeoutMs / 1000}s`.trim();
  else if (result.aborted) stderr = `${stderr}\nCancelled`.trim();
  const exitCode = result.timedOut || result.aborted || result.error ? null : result.exitCode;
  // What it printed reaches the agent and the Hooks panel: secrets by their names
  const mask = sessionSecretMask(env) ?? ((text: string) => text);
  return {
    exitCode,
    stdout: mask(capOutput(result.stdout).trim()),
    stderr: mask(stderr),
    timedOut: result.timedOut,
    durationMs: result.durationMs,
    blocked: exitCode !== 0,
  };
}

/** A history record for a shell run. */
export function createShellHookRunRecord(
  loaded: LoadedHook,
  result: HookShellResult,
  opts: { source: HookRunRecord['source']; startedAt: number; trigger?: HookTrigger; filePath?: string; toolName?: string },
): HookRunRecord {
  return {
    runId: randomUUID(),
    hookId: loaded.id,
    scope: loaded.scope,
    name: loaded.hook.name,
    trigger: opts.trigger ?? loaded.hook.trigger,
    actionType: 'shell',
    ts: opts.startedAt,
    durationMs: result.durationMs,
    ok: result.exitCode === 0,
    source: opts.source,
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    ...(result.timedOut ? { timedOut: true } : {}),
    // A refusal only where the trigger can block (a non-zero exit elsewhere, or from the Run button, is a failure)
    ...(result.blocked && !result.timedOut && opts.source === 'event' && canHookTriggerBlock(opts.trigger ?? loaded.hook.trigger) ? { blocked: true } : {}),
    ...(opts.filePath ? { filePath: opts.filePath } : {}),
    ...(opts.toolName ? { toolName: opts.toolName } : {}),
  };
}

/** A history record for an agent run (the session it started, or why it failed). */
export function createAgentHookRunRecord(
  loaded: LoadedHook,
  outcome: { sessionId?: string; error?: string },
  opts: { source: HookRunRecord['source']; startedAt: number; trigger?: HookTrigger },
): HookRunRecord {
  return {
    runId: randomUUID(),
    hookId: loaded.id,
    scope: loaded.scope,
    name: loaded.hook.name,
    trigger: opts.trigger ?? loaded.hook.trigger,
    actionType: 'agent',
    ts: opts.startedAt,
    durationMs: Date.now() - opts.startedAt,
    ok: !outcome.error,
    source: opts.source,
    ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
    ...(outcome.error ? { error: outcome.error } : {}),
  };
}
