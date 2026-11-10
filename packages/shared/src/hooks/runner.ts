/**
 * Hook runner: find the hooks an event fires, and run shell actions.
 *
 * Shell actions run through the user's shell (`$SHELL -c`, `/bin/sh` without
 * one; `cmd.exe` on Windows) in the project root, or in the action's `cwd`.
 * Unlike automation scripts (NEXGILE_*-only env, no shell), a hook command is
 * the user's own command line for their project — `bun run lint`, `npm test` —
 * so it gets the app's full environment (PATH included) plus NEXGILE_* event
 * context. On timeout the whole process tree is killed.
 *
 * Contract the triggers rely on (E7-2 …): `blocked` is true when the command
 * did not exit 0 (a non-zero exit, a timeout or a spawn failure). Blocking
 * triggers (promptSubmit, preToolUse) stop on it; others just record it.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { matchesHookMatcher } from './matcher.ts';
import { clampHookTimeout } from './schema.ts';
import { loadRunnableHooks } from './storage.ts';
import type {
  HookDefinition,
  HookMatchContext,
  HookRunContext,
  HookRunRecord,
  HookShellResult,
  HookTrigger,
  LoadedHook,
} from './types.ts';

/** Cap for captured stdout/stderr, each. */
export const HOOK_OUTPUT_MAX_BYTES = 16 * 1024;
/** Cap for large env values (prompt, tool input). */
const ENV_VALUE_MAX_LENGTH = 32 * 1024;
/** Grace period between SIGTERM and SIGKILL. */
const SIGKILL_GRACE_MS = 3_000;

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

/** The shell a command runs in (`spawn`'s `shell` option). */
function resolveShell(): string | true {
  if (process.platform === 'win32') return true; // %ComSpec% (cmd.exe) /d /s /c
  const shell = process.env.SHELL;
  return shell && existsSync(shell) ? shell : '/bin/sh';
}

/** Kill the command and everything it started. */
function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } catch {
      child.kill(signal);
    }
    return;
  }
  try {
    process.kill(-child.pid, signal); // the process group (spawned detached)
  } catch {
    child.kill(signal);
  }
}

/** Resolve the action's working directory (relative to the project root). */
export function resolveHookCwd(projectRoot: string, cwd?: string): string {
  if (!cwd) return projectRoot;
  return isAbsolute(cwd) ? cwd : resolve(projectRoot, cwd);
}

/**
 * Run a hook's shell action. Never throws for a failing command: every
 * outcome is folded into the result.
 */
export async function runShellHookAction(hook: HookDefinition, ctx: HookRunContext): Promise<HookShellResult> {
  if (hook.action.type !== 'shell') {
    throw new TypeError(`Hook "${hook.name}" has a ${hook.action.type} action, not a shell action`);
  }
  const { command } = hook.action;
  const cwd = resolveHookCwd(ctx.projectRoot, hook.action.cwd);
  const startTime = Date.now();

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
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  Object.assign(env, buildHookEnv(hook, ctx));

  return new Promise<HookShellResult>((resolvePromise) => {
    let child: ChildProcess;
    try {
      child = spawn(command, {
        cwd,
        env,
        shell: resolveShell(),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      resolvePromise({ exitCode: null, stdout: '', stderr: message, timedOut: false, durationMs: Date.now() - startTime, blocked: true });
      return;
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const capture = (current: string, chunk: Buffer): string =>
      current.length >= HOOK_OUTPUT_MAX_BYTES
        ? current
        : (current + chunk.toString('utf-8')).slice(0, HOOK_OUTPUT_MAX_BYTES);
    child.stdout?.on('data', (chunk: Buffer) => { stdout = capture(stdout, chunk); });
    child.stderr?.on('data', (chunk: Buffer) => { stderr = capture(stderr, chunk); });

    const stop = () => {
      killTree(child, 'SIGTERM');
      killTimer = setTimeout(() => killTree(child, 'SIGKILL'), SIGKILL_GRACE_MS);
    };
    const termTimer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const onAbort = () => {
      aborted = true;
      stop();
    };
    if (ctx.signal) {
      if (ctx.signal.aborted) onAbort();
      else ctx.signal.addEventListener('abort', onAbort, { once: true });
    }

    const settle = (exitCode: number | null, extraError?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(termTimer);
      if (killTimer) clearTimeout(killTimer);
      ctx.signal?.removeEventListener('abort', onAbort);
      let err = stderr.trim();
      if (extraError) err = `${err}\n${extraError}`.trim();
      if (timedOut) err = `${err}\nTimed out after ${timeoutMs / 1000}s`.trim();
      else if (aborted) err = `${err}\nCancelled`.trim();
      const code = timedOut || aborted ? null : exitCode;
      resolvePromise({
        exitCode: code,
        stdout: stdout.trim(),
        stderr: err,
        timedOut,
        durationMs: Date.now() - startTime,
        blocked: code !== 0,
      });
    };

    child.on('error', (error) => settle(null, error.message));
    child.on('close', (code) => settle(code));
  });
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
    ...(result.blocked ? { blocked: true } : {}),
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
