/**
 * AUT-4: **Only when …** with a script: a file of the workspace says whether something that came in starts a run of a task. The platform keeps the check
 * and what came in (`apps/platform-api/src/cowork/task-checks`) and asks for it here before each run (`automations:checkStarts`).
 *
 * What the script gets, and what it says:
 * - The event as JSON on its standard input, the same fields that the task's instructions name with `{{event.…}}`; and its number, kind, time and title in the
 *   environment (`NEXGILE_EVENT_…`).
 * - Its exit code is the answer: 0 a run begins, 10 it does not, 20 the script is not sure. Every other code is a failure: 1 is what a program ends with that
 *   crashed, so it can never say no.
 * - What it writes to its standard output may say why, and give the run something: a JSON object with a `reason` and other names, whose values the instructions
 *   use as `{{check.<name>}}`, or a plain line, the last one of which is the reason.
 *
 * It runs in the folder in which the task works, in the sandbox of the workspace: it reads what is there, writes only to a folder of its own that goes away
 * with it, sees no secret of the workspace, and reaches no network unless the person allowed that. After ten seconds it is ended with all that it started. Where
 * there is no sandbox it is not run at all.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statfsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { applyScriptIsolation, createScriptRuntimeEnv, isPathWithinDirectory, resolveScriptRuntime } from '@nexgile/session-tools-core';
import { withoutDeniedEnv } from '../sandbox/command-env.ts';
import { getCommandLauncher, hostHasSandbox } from '../sandbox/command-launcher.ts';
import { isSandboxForced } from '../sandbox/settings.ts';
import { createLogger } from '../utils/debug.ts';

const log = createLogger('task-check');

export const CHECK_EXIT = { yes: 0, no: 10, unsure: 20 } as const;
export const CHECK_SCRIPT_MS = 10_000;
/** What a script writes is read to its end, so that it does not wait for a reader, and this much of the end is kept. */
const OUTPUT_KEPT = 64 * 1024;
const REASON_MAX = 300;
const RESULTS_MAX = 50;
const RESULT_CHARS = 1_000;
const NAME_CHARS = 200;
/** With less than this free nothing is started: even the folder of the script could not be written. */
const FREE_BYTES = 20 * 1024 * 1024;

export interface CheckScript {
  /** From the folder in which the task works. */
  script: string;
  network: boolean;
}
export interface CheckEvent {
  /** The event as JSON. */
  json: string;
  number: number;
  /** What brought it: `address`, or the kind of trigger. */
  kind: string;
  at: string;
  title?: string;
}
export const SCRIPT_CHECK_PROBLEMS = ['no_script', 'too_slow', 'script_error', 'no_disk', 'not_started'] as const;
export type ScriptCheckProblem = (typeof SCRIPT_CHECK_PROBLEMS)[number];
export interface ScriptCheckAnswer {
  answer: 'yes' | 'no' | 'unsure' | 'failed';
  /** In the words of the script; of one that failed the last line that it wrote. */
  reason?: string;
  problem?: ScriptCheckProblem;
  /** What it worked out for the run. */
  result?: Record<string, string>;
}

/** The program for a kind of file. */
export const CHECK_RUNTIMES: Readonly<Record<string, 'bun' | 'node' | 'python3' | 'shell'>> = { '.ts': 'bun', '.mts': 'bun', '.js': 'bun', '.mjs': 'bun', '.cjs': 'bun', '.py': 'python3', '.sh': 'shell' };

const problem = (name: ScriptCheckProblem, reason?: string | null): ScriptCheckAnswer => ({ answer: 'failed', problem: name, ...(reason ? { reason } : {}) });

/** One line, without the signs that nobody sees or that turn it around. */
function lineOf(text: string, max: number): string | null {
  const line = text.toWellFormed().replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').trim();
  return line === '' ? null : line.length > max ? `${line.slice(0, max - 1).toWellFormed()}…` : line;
}
/** The line that says what went wrong: programs write a stack below it, or their version. */
const troubleLine = (text: string): string | undefined => text.split('\n').findLast((line) => /^\s*(?:error|[A-Z]\w*(?:Error|Exception))\b.*:\s*\S/.test(line)) ?? lastLine(text);
const lastLine = (text: string): string | undefined => text.split('\n').findLast((line) => line.trim() !== '');

function objectIn(text: string | undefined): Record<string, unknown> | null {
  if (!text?.trim().startsWith('{')) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** What a script wrote: its reason, and the values for the run. */
export function readCheckOutput(stdout: string): { reason?: string; result?: Record<string, string> } {
  const last = lastLine(stdout);
  const object = objectIn(stdout) ?? objectIn(last);
  if (!object) {
    const reason = last === undefined ? null : lineOf(last, REASON_MAX);
    return reason ? { reason } : {};
  }
  const { reason: said, ...rest } = object;
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(rest)) {
    // `{{check.answer}}` and `{{check.reason}}` are what the check itself says
    if (Object.keys(result).length >= RESULTS_MAX || value === null || value === undefined || name === 'answer') continue;
    const key = lineOf(name, NAME_CHARS)?.replace(/[{}]/g, '').trim();
    const text = (typeof value === 'string' ? value : JSON.stringify(value)).replaceAll('\0', '').toWellFormed();
    if (key) result[key] = text.length > RESULT_CHARS ? `${text.slice(0, RESULT_CHARS - 1).toWellFormed()}…` : text;
  }
  const reason = typeof said === 'string' ? lineOf(said, REASON_MAX) : null;
  return { ...(reason ? { reason } : {}), ...(Object.keys(result).length > 0 ? { result } : {}) };
}

/** What its end says. `code` null: it was ended by a signal. */
export function readCheckEnd({ code, isLate, stdout, stderr }: { code: number | null; isLate: boolean; stdout: string; stderr: string }): ScriptCheckAnswer {
  const said = readCheckOutput(stdout);
  if (isLate) return problem('too_slow');
  if (code === CHECK_EXIT.yes) return { answer: 'yes', ...said };
  if (code === CHECK_EXIT.no) return { answer: 'no', ...said };
  if (code === CHECK_EXIT.unsure) return { answer: 'unsure', ...said };
  return problem('script_error', lineOf(troubleLine(stderr) ?? lastLine(stdout) ?? '', REASON_MAX));
}

const isFull = (error: unknown): boolean => ['ENOSPC', 'EDQUOT'].includes(String((error as NodeJS.ErrnoException | null)?.code)) || /no space left on device/i.test(error instanceof Error ? error.message : '');

export interface RunCheckOptions {
  /** The folder in which the task works. */
  folder: string;
  signal?: AbortSignal;
  /** Shorter in tests. */
  timeoutMs?: number;
  /** Bytes that are free where the script would write; a test gives its own. */
  freeBytes?: (folder: string) => number;
}

/** Never throws: whatever goes wrong is an answer, and none of those starts a run. */
export async function runCheckScript(check: CheckScript, event: CheckEvent, options: RunCheckOptions): Promise<ScriptCheckAnswer> {
  const folder = resolve(options.folder);
  if (isAbsolute(check.script)) return problem('no_script');
  const path = join(folder, check.script);
  // whether it is there first: a link can be followed only when it is
  if (!existsSync(path) || !isPathWithinDirectory(path, folder) || !statSync(path).isFile()) return problem('no_script');
  const kind = CHECK_RUNTIMES[extname(path).toLowerCase()];
  if (!kind) return problem('no_script');
  let own: string | undefined;
  const id = `check-${crypto.randomUUID().slice(0, 12)}`;
  try {
    const free = options.freeBytes ?? ((at: string) => { const disk = statfsSync(at); return Number(disk.bavail) * Number(disk.bsize); });
    if (free(tmpdir()) < FREE_BYTES || free(folder) < FREE_BYTES) return problem('no_disk');
    own = mkdtempSync(join(tmpdir(), 'nexgile-check-'));
    const runtime = kind === 'shell' ? { command: existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', argsPrefix: [] as string[] } : resolveScriptRuntime(kind);
    const args = [...runtime.argsPrefix, path];
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(createScriptRuntimeEnv({ language: kind === 'shell' ? 'bun' : kind, dataDir: own }))) if (typeof value === 'string') env[name] = value;
    Object.assign(env, { NEXGILE_EVENT_KIND: event.kind, NEXGILE_EVENT_AT: event.at, NEXGILE_EVENT_NUMBER: String(event.number), NEXGILE_EVENT_TITLE: (event.title ?? '').replaceAll('\0', '') });
    const launcher = getCommandLauncher();
    if (launcher && !hostHasSandbox()) return problem('not_started');
    let plan: { file: string; args: string[]; env: Record<string, string> };
    if (launcher) {
      plan = await launcher({
        command: runtime.command, args, cwd: folder, cwdReadOnly: true, writable: [own], env: withoutDeniedEnv(env), purpose: 'script', sessionId: id,
        ...(check.network ? {} : { network: 'blocked' as const }),
      });
    } else {
      // one of this machine's: it has no network whatever was chosen
      const isolation = isSandboxForced() ? null : applyScriptIsolation(runtime.command, args, own);
      if (isolation?.status !== 'enforced') return problem('not_started');
      plan = { file: isolation.command, args: isolation.args, env };
    }
    return await ended(plan, folder, event.json, options);
  } catch (error) {
    log.warn(`A check could not be started: ${error instanceof Error ? error.message : String(error)}`);
    return problem(isFull(error) ? 'no_disk' : 'not_started');
  } finally {
    getCommandLauncher()?.release?.({ purpose: 'script', sessionId: id });
    if (own) rmSync(own, { recursive: true, force: true });
  }
}

function ended(plan: { file: string; args: string[]; env: Record<string, string> }, cwd: string, input: string, { signal, timeoutMs = CHECK_SCRIPT_MS }: RunCheckOptions): Promise<ScriptCheckAnswer> {
  return new Promise((done, fail) => {
    const child = spawn(plan.file, plan.args, { cwd, env: plan.env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    const kept = { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    let isLate = false;
    const end = (): void => {
      try {
        // with all that it started, whatever they do with a polite signal: the sandbox ends with its first process
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const late = (): void => {
      isLate = true;
      end();
      // a program that got away from its group may hold the output open: the answer does not wait for it
      setTimeout(() => settle(null), 1_000).unref?.();
    };
    const timer = setTimeout(late, timeoutMs);
    signal?.addEventListener('abort', late, { once: true });
    if (signal?.aborted) late();
    let isSettled = false;
    const settle = (code: number | null): void => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', late);
      done(readCheckEnd({ code, isLate, stdout: kept.stdout.toString('utf8'), stderr: kept.stderr.toString('utf8') }));
    };
    for (const part of ['stdout', 'stderr'] as const) child[part].on('data', (chunk: Buffer) => {
      const all = Buffer.concat([kept[part], chunk]);
      kept[part] = all.length > OUTPUT_KEPT ? all.subarray(all.length - OUTPUT_KEPT) : all;
    });
    // one that reads nothing closes its input early
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
    child.on('error', (error) => {
      clearTimeout(timer);
      if (!isSettled) fail(error);
      isSettled = true;
    });
    child.on('close', settle);
    // its own end counts: what it started and left behind ends with it
    child.on('exit', (code) => {
      setTimeout(() => {
        end();
        setTimeout(() => settle(code), 300).unref?.();
      }, 300).unref?.();
    });
  });
}
