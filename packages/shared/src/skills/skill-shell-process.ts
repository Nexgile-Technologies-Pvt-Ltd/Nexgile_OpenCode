/**
 * Runs one `!` command of a skill or command (SKL-07) and keeps what it prints, stdout and stderr
 * apart: stdout takes the command's place, and on a failure stderr does. Node-only.
 *
 * The command runs in the platform's default shell (`/bin/sh`, cmd.exe on Windows), in `cwd`,
 * with no input. Elsewhere than Windows it leads a process group of its own, so the timeout and a
 * stopped turn end whatever it left running too. Each stream keeps a little more than one
 * output's cap; the rest is read and dropped.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { SKILL_SHELL_OUTPUT_MAX_CHARS, SKILL_SHELL_TIMEOUT_MS, type SkillShellRunResult } from './skill-shell.ts';

export interface SkillShellProcessOptions {
  command: string;
  cwd: string;
  timeoutMs?: number;
  /** Ends the command early (the turn stopped). */
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

/** Enough of a stream to know it was cut: one character over the cap. */
const KEEP_CHARS = SKILL_SHELL_OUTPUT_MAX_CHARS + 1;

function keep() {
  const decoder = new StringDecoder('utf8');
  let text = '';
  return {
    add(chunk: Buffer) {
      if (text.length >= KEEP_CHARS) return;
      text += decoder.write(chunk);
      if (text.length > KEEP_CHARS) text = text.slice(0, KEEP_CHARS);
    },
    value() {
      return text.length >= KEEP_CHARS ? text : (text + decoder.end()).slice(0, KEEP_CHARS);
    },
  };
}

export async function runSkillShellProcess(options: SkillShellProcessOptions): Promise<SkillShellRunResult> {
  const { command, cwd, timeoutMs = SKILL_SHELL_TIMEOUT_MS, signal } = options;
  if (signal?.aborted) return { stdout: '', stderr: 'Stopped before it ran.', exitCode: 1 };
  const windows = process.platform === 'win32';
  let child: ChildProcess;
  try {
    child = spawn(command, {
      cwd,
      env: options.env ?? process.env,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !windows,
      windowsHide: true,
    });
  } catch (error) {
    return { stdout: '', stderr: error instanceof Error ? error.message : String(error), exitCode: 1 };
  }

  const stdout = keep();
  const stderr = keep();
  child.stdout?.on('data', (chunk: Buffer) => stdout.add(chunk));
  child.stderr?.on('data', (chunk: Buffer) => stderr.add(chunk));

  let timedOut = false;
  let spawnError: Error | undefined;
  const stop = () => {
    if (!windows && child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // The group is gone
      }
    }
    try {
      child.kill('SIGKILL');
    } catch {
      // Already gone
    }
  };

  const exitCode = await new Promise<number | undefined>((resolve) => {
    let settled = false;
    const settle = (code: number | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(code);
    };
    const onAbort = () => {
      stop();
      settle(undefined);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
      settle(undefined);
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (error) => {
      spawnError = error;
      settle(1);
    });
    child.on('close', (code) => settle(code ?? undefined));
  });

  // Whatever it left behind in its group ends with it
  if (!windows && child.pid && !timedOut) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // Nothing left
    }
  }

  return {
    stdout: stdout.value(),
    stderr: spawnError ? spawnError.message : stderr.value(),
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(timedOut ? { timedOut: true } : {}),
  };
}
