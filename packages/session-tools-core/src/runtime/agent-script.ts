/**
 * How `transform_data` and `script_sandbox` start the script that an agent wrote. Nobody is asked before, in any mode, so it runs apart from everything else:
 *
 * - in the sandbox of the host where there is one (the cloud runner, `SessionToolContext.launchScript`),
 * - on a person's own computer in one of this machine's (`isolateAgentScript`), with a handful of variables instead of the whole environment,
 * - where there is neither: only when the caller takes it (`plainly`), which has to have been asked about as a command.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { SessionToolContext } from '../context.ts';
import { isPathWithinDirectory } from './path-security.ts';
import { localProgram } from './local-program.ts';
import { resolveScriptRuntime, type ResolvedScriptRuntime, type ScriptRuntimeLanguage } from './resolve-script-runtime.ts';
import { agentScriptEnv, createScriptRuntimeEnv, definedEnv, scriptTempDir } from './sandbox-env.ts';
import { isolateAgentScript, type ScriptIsolationPlan } from './script-isolation.ts';

export interface AgentScript {
  language: ScriptRuntimeLanguage;
  script: string;
  /** The session's data folder, which is there: where the script runs, and all it may write. */
  dataDir: string;
  /** Files that it gets as its arguments, already checked. */
  inputs: string[];
  /** Its last argument, in the data folder. */
  output?: string;
}

export interface AgentScriptStart {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  runtime: ResolvedScriptRuntime;
  backend: 'host' | ScriptIsolationPlan['backend'];
  /** Takes the file with the script away. */
  release: () => void;
}

/** Null: nothing keeps it apart here, and it was not to be started `plainly`. */
export async function startOfAgentScript(ctx: SessionToolContext, { language, script, dataDir, inputs, output }: AgentScript, { plainly = false } = {}): Promise<AgentScriptStart | null> {
  const runtime = resolveScriptRuntime(language);
  const file = `craft-script-${randomUUID()}${language === 'python3' ? '.py' : '.js'}`;
  const write = (path: string) => writeFileSync(path, script, { encoding: 'utf-8', flag: 'wx' });

  // In the data folder, not in the system's temporary one: the host's sandbox has a temporary folder of its own
  const inData = join(scriptTempDir(dataDir), file);
  const hosted = await ctx.launchScript?.({
    command: runtime.command,
    args: [...runtime.argsPrefix, inData, ...inputs, ...(output ? [output] : [])],
    cwd: dataDir,
    env: definedEnv(createScriptRuntimeEnv({ language, dataDir })),
    readable: inputs,
  });
  if (hosted) {
    write(inData);
    return { ...hosted, cwd: dataDir, runtime, backend: 'host', release: () => rmSync(inData, { force: true }) };
  }

  const program = await localProgram(language, runtime);
  // Outside of the data folder, in which another script may run at this moment
  const own = mkdtempSync(join(realpathSync(tmpdir()), 'nexgile-script-'));
  const release = () => rmSync(own, { recursive: true, force: true });
  try {
    const writable = realpathSync(dataDir);
    const path = join(own, file);
    write(path);
    const real = inputs.map(input => realpathSync(input));
    const args = [path, ...real, ...(output ? [join(writable, relative(dataDir, output))] : [])];
    // What lies in the data folder is there anyway, and a script could put a link in its place. The folder of the script and not the file alone: Bun lists the folder of what it
    // starts, and on a Mac it found no script otherwise
    const isolation = isolateAgentScript(program.command, args, { writable, readable: [own, ...real.filter(input => !isPathWithinDirectory(input, writable))], program: program.places });
    if (!isolation && !plainly) {
      release();
      return null;
    }
    return {
      command: isolation?.command ?? program.command,
      args: isolation?.args ?? args,
      env: definedEnv(createScriptRuntimeEnv({ language, dataDir: writable }, agentScriptEnv())),
      cwd: writable,
      runtime,
      backend: isolation?.backend ?? 'none',
      release,
    };
  } catch (error) {
    release();
    throw error;
  }
}

export interface AgentScriptEnd {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
}

/** More than this of what it prints is not kept: a script that prints without an end must not fill the memory of the app. */
const KEPT_CHARS = 1_000_000;

export function runAgentScript({ command, args, env, cwd }: AgentScriptStart, { timeoutMs, stdin }: { timeoutMs: number; stdin?: string }): Promise<AgentScriptEnd> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd, env, stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], windowsHide: true });
    const kept = { stdout: '', stderr: '' };
    let timedOut = false;
    const end = (code: number | null) => {
      clearTimeout(timer);
      done({ ...kept, code, timedOut });
    };
    // Not the `timeout` of spawn: it sends a signal that a script can ignore, and the answer would never come
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
      // What it started may hold the output open
      setTimeout(() => end(null), 1_000).unref?.();
    }, timeoutMs);
    for (const part of ['stdout', 'stderr'] as const) child[part]!.setEncoding('utf8').on('data', (text: string) => {
      if (kept[part].length < KEPT_CHARS) kept[part] += text;
    });
    // A script need not read what it gets: its end is no error of this process
    child.stdin?.on('error', () => {});
    child.stdin?.end(stdin);
    child.on('close', end);
    child.on('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
  });
}

/** For the agent, beside what Python or Node says of a package that is not there. */
export const NO_PACKAGES = 'The script has the standard library and no network. What needs a package goes into a command of its own, which writes the file that the script reads.';

export const wantsPackage = (stderr: string): boolean => /\bModuleNotFoundError\b|\bERR_MODULE_NOT_FOUND\b|\bCannot find (?:module|package)\b/.test(stderr);
