/**
 * Variables hooks keep for the agent's commands (Claude Code's
 * `CLAUDE_ENV_FILE`). A command hook on TaskStart (Claude Code's
 * SessionStart), Setup, CwdChanged or FileChanged is handed a file, as
 * `NEXGILE_ENV_FILE` and `CLAUDE_ENV_FILE`, and may append
 * `export NAME=value` lines to it; every shell command the agent runs after
 * that starts with what the files set.
 *
 * Three files per session, in `<session folder>/hook-env/`, applied in this
 * order:
 *
 *  - `setup.sh`, for Setup.
 *  - `session.sh`, for TaskStart. Emptied as the session starts (new or
 *    resumed), so its hooks write it afresh rather than once more on top.
 *  - `cwd.sh`, for CwdChanged and FileChanged. Emptied when the directory the
 *    agent's commands run in changes, before CwdChanged runs: as in Claude
 *    Code, what they wrote lasts until the next change of directory.
 *
 * The session folder holds them, so deleting the session deletes them.
 *
 * How a command gets them depends on the backend:
 *  - Claude: Claude Code runs the files as shell code before each command, and
 *    so does the app: the Bash call's command is prefixed with sourcing them
 *    (`hookEnvShellPrefix`).
 *  - Pi: the command gets what the files leave in the environment, worked out
 *    once per change of the files (`hookCommandEnv`): on POSIX they are run in
 *    order by bash (`set -a`, so a plain `NAME=value` counts too), and every
 *    variable they add, change or unset is applied to the command, whatever
 *    shell runs it. On Windows they are read without running them, as Claude
 *    Code reads them for a PowerShell command, and only when every line is a
 *    plain assignment (`plainAssignments`). In the cloud (`NEXGILE_SANDBOX_REQUIRED=1`, RUN-16) they are read
 *    that way on every platform: running them would run a hook's code outside the sandbox.
 */

import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from '../utils/guarded-fs.ts';
import { join } from 'node:path';
import type { HookEventName } from './events.ts';
import { isSandboxForced } from '../sandbox/settings.ts';

export type HookEnvFileKind = 'setup' | 'session' | 'cwd';

/** The events whose command hooks get a file, and which one. */
export const HOOK_ENV_FILE_EVENTS: ReadonlyMap<HookEventName, HookEnvFileKind> = new Map<HookEventName, HookEnvFileKind>([
  ['Setup', 'setup'],
  ['TaskStart', 'session'],
  ['CwdChanged', 'cwd'],
  ['FileChanged', 'cwd'],
]);

/** The events that empty their file before their hooks run. */
const CLEARED_BY: ReadonlySet<HookEventName> = new Set<HookEventName>(['TaskStart', 'CwdChanged']);

const KINDS: readonly HookEnvFileKind[] = ['setup', 'session', 'cwd'];

/** The folder of a session's files: `<session folder>/hook-env`. */
export function hookEnvDir(sessionFolder: string): string {
  return join(sessionFolder, 'hook-env');
}

/** The path of one of the files, its folder made. The file itself may not exist yet. */
export function hookEnvFile(dir: string, kind: HookEnvFileKind): string {
  mkdirSync(dir, { recursive: true });
  return join(dir, `${kind}.sh`);
}

/**
 * The file an event's hooks write to, emptied first when the event starts it
 * afresh (TaskStart, CwdChanged). Undefined when the event has none, or the
 * folder cannot be made: the hooks then run without one, nothing else is lost.
 */
export function envFileForHookEvent(dir: string | undefined, event: HookEventName): string | undefined {
  const kind = HOOK_ENV_FILE_EVENTS.get(event);
  if (!dir || !kind) return undefined;
  try {
    const file = hookEnvFile(dir, kind);
    if (CLEARED_BY.has(event)) writeFileSync(file, '');
    return file;
  } catch {
    return undefined;
  }
}

/** The session's files that hold something, in the order they apply, with a stamp of each. */
function nonEmptyFiles(dir: string): { files: string[]; stamps: string[] } {
  const files: string[] = [];
  const stamps: string[] = [];
  for (const kind of KINDS) {
    const file = join(dir, `${kind}.sh`);
    try {
      const stat = statSync(file);
      if (stat.isFile() && stat.size > 0) {
        files.push(file);
        stamps.push(`${file}:${stat.size}:${stat.mtimeMs}`);
      }
    } catch {
      // No file yet
    }
  }
  return { files, stamps };
}

/** A path as bash reads it in single quotes (Git Bash on Windows takes forward slashes). */
function shellQuotePath(path: string, platform: NodeJS.Platform): string {
  const p = platform === 'win32' ? path.replace(/\\/g, '/') : path;
  return `'${p.replace(/'/g, `'\\''`)}'`;
}

/**
 * The shell code that runs the session's files before a Bash command, as
 * Claude Code does with `CLAUDE_ENV_FILE` (`set -a`: a plain NAME=value is
 * exported too). Their output and input are kept from the command: the files
 * are for setting variables. Null when no file holds anything.
 */
export function hookEnvShellPrefix(dir: string | undefined, platform: NodeJS.Platform = process.platform): string | null {
  if (!dir) return null;
  const { files } = nonEmptyFiles(dir);
  if (files.length === 0) return null;
  const sources = files.map(file => {
    const quoted = shellQuotePath(file, platform);
    return `[ -f ${quoted} ] && . ${quoted};`;
  }).join(' ');
  return `{ set -a; ${sources} set +a; } >/dev/null 2>&1 </dev/null; `;
}

/** A Bash command with the session's files run first (unchanged when there are none). */
export function withHookEnv(command: string, dir: string | undefined, platform: NodeJS.Platform = process.platform): string {
  const prefix = hookEnvShellPrefix(dir, platform);
  return prefix ? `${prefix}${command}` : command;
}

/** What the agent's commands are given from the files: variables to set, and names to remove. */
export interface HookCommandEnv {
  set: Readonly<Record<string, string>>;
  unset: readonly string[];
}

/** Names the shell sets for itself, never a hook's doing. */
const SHELL_OWN = new Set(['_', 'SHLVL', 'PWD', 'OLDPWD', 'BASHOPTS', 'SHELLOPTS', 'BASH_EXECUTION_STRING']);

/** The last result per folder, kept while its files stay as they were. */
const evaluated = new Map<string, { stamp: string; env: HookCommandEnv | undefined }>();

/** How long the files may take to run. */
const EVALUATE_TIMEOUT_MS = 10_000;

/**
 * What the session's files give the agent's commands, or undefined when they
 * give nothing (no file, all empty, or a run that failed). `cwd` is where the
 * files run, which is where the command does.
 */
export async function hookCommandEnv(
  dir: string | undefined,
  cwd: string,
  options: { platform?: NodeJS.Platform; baseEnv?: NodeJS.ProcessEnv; forcedEnv?: NodeJS.ProcessEnv } = {},
): Promise<HookCommandEnv | undefined> {
  if (!dir) return undefined;
  const { files, stamps } = nonEmptyFiles(dir);
  if (files.length === 0) {
    evaluated.delete(dir);
    return undefined;
  }
  const stamp = `${cwd}\n${stamps.join('\n')}`;
  const cached = evaluated.get(dir);
  if (cached?.stamp === stamp) return cached.env;

  const platform = options.platform ?? process.platform;
  const baseEnv = options.baseEnv ?? process.env;
  // In the cloud (RUN-16) the files are read, never run: a hook wrote them from inside the sandbox, and running them
  // here would run its code outside it, with the runner's environment
  const env = platform === 'win32' || isSandboxForced(options.forcedEnv ?? process.env)
    ? readPlainFiles(files)
    : await runFiles(files, cwd, baseEnv).catch(error => {
        console.error(`[hooks] the variables hooks wrote could not be read: ${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      });
  evaluated.set(dir, { stamp, env });
  return env;
}

/** A command's environment with what the files give applied. */
export function applyHookCommandEnv(base: NodeJS.ProcessEnv, extra: HookCommandEnv | undefined): NodeJS.ProcessEnv {
  if (!extra) return base;
  const env: NodeJS.ProcessEnv = { ...base, ...extra.set };
  for (const name of extra.unset) delete env[name];
  return env;
}

/** Forgets what was worked out for every folder: tests. */
export function forgetHookCommandEnvForTests(): void {
  evaluated.clear();
}

const SPLIT = '__NEXGILE_HOOK_ENV_SPLIT__';

/** The environment before and after the files, `dump` printing it. */
const script = (dump: string) =>
  `${dump}; printf '\\0%s\\0' '${SPLIT}'; set -a; ` +
  `for __nexgile_env_file in "$@"; do . "$__nexgile_env_file" >/dev/null 2>&1 </dev/null; done; ` +
  `set +a; unset __nexgile_env_file; ${dump}`;

/** Runs the files with bash, as a command would start from them, and compares the environment before and after. */
async function runFiles(files: string[], cwd: string, baseEnv: NodeJS.ProcessEnv): Promise<HookCommandEnv> {
  let stdout: string;
  try {
    // bash's own list of what is exported, printed NUL-separated: no `env -0`, which older macOS lacks
    const dump = `for n in $(compgen -e); do printf '%s=%s\\0' "$n" "\${!n}"; done`;
    stdout = await run('bash', ['--noprofile', '--norc', '-c', script(dump), 'nexgile-hook-env', ...files], cwd, baseEnv);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    stdout = await run('sh', ['-c', script('env -0'), 'nexgile-hook-env', ...files], cwd, baseEnv);
  }
  const at = stdout.indexOf(`\0${SPLIT}\0`);
  if (at < 0) throw new Error('the shell printed no environment');
  const before = parseEnv(stdout.slice(0, at));
  const after = parseEnv(stdout.slice(at + SPLIT.length + 2));
  const set: Record<string, string> = {};
  const unset: string[] = [];
  for (const [name, value] of after) {
    if (!SHELL_OWN.has(name) && before.get(name) !== value) set[name] = value;
  }
  for (const name of before.keys()) {
    if (!SHELL_OWN.has(name) && !after.has(name)) unset.push(name);
  }
  return { set, unset };
}

function run(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd, env, timeout: EVALUATE_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });
}

/** `env -0` output: NAME=value, each ended by a NUL. */
function parseEnv(text: string): Map<string, string> {
  const env = new Map<string, string>();
  for (const entry of text.split('\0')) {
    const at = entry.indexOf('=');
    if (at > 0) env.set(entry.slice(0, at), entry.slice(at + 1));
  }
  return env;
}

function readPlainFiles(files: string[]): HookCommandEnv | undefined {
  const set: Record<string, string> = {};
  for (const file of files) {
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      // Gone since: nothing from it
    }
    const assignments = plainAssignments(text);
    if (!assignments) {
      console.error(`[hooks] ${file} is not all plain assignments; its variables are not given to commands`);
      return undefined;
    }
    Object.assign(set, assignments);
  }
  return Object.keys(set).length > 0 ? { set, unset: [] } : undefined;
}

const ASSIGNMENT = /^(?:export\s+|declare\s+-x\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

/**
 * The variables a file sets when every line is a blank, a `#` comment or one
 * plain assignment (`export NAME=value`, `declare -x NAME=value` or
 * `NAME=value`) whose value bash would use as written: unquoted text of
 * letters, digits and `_ @ % + = : , . / -`, text in single quotes, and text
 * in double quotes with any `$`, backtick or `"` escaped. Claude Code's rule
 * for a PowerShell command. Undefined when any line is anything else.
 */
export function plainAssignments(text: string): Record<string, string> | undefined {
  const set: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = ASSIGNMENT.exec(line);
    const value = match ? plainValue(match[2]!) : undefined;
    if (!match || value === undefined) return undefined;
    set[match[1]!] = value;
  }
  return set;
}

const UNQUOTED = /^[A-Za-z0-9_@%+=:,./-]$/;

/** One assignment's value as bash reads it, or undefined when it needs a shell to read. */
function plainValue(text: string): string | undefined {
  let value = '';
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (char === "'") {
      const end = text.indexOf("'", index + 1);
      if (end < 0) return undefined;
      value += text.slice(index + 1, end);
      index = end + 1;
    } else if (char === '"') {
      index++;
      for (;;) {
        if (index >= text.length) return undefined;
        const inner = text[index]!;
        if (inner === '"') {
          index++;
          break;
        }
        if (inner === '\\' && index + 1 < text.length && '$`"\\'.includes(text[index + 1]!)) {
          value += text[index + 1];
          index += 2;
          continue;
        }
        if (inner === '$' || inner === '`') return undefined;
        value += inner;
        index++;
      }
    } else if (UNQUOTED.test(char)) {
      value += char;
      index++;
    } else {
      return undefined;
    }
  }
  return value;
}
