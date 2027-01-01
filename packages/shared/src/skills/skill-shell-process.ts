/**
 * Runs one `!` command of a skill or command (SKL-07) and keeps what it prints, stdout and stderr
 * apart: stdout takes the command's place, and on a failure stderr does. Node-only.
 *
 * The command runs in the platform's default shell (`/bin/sh`, cmd.exe on Windows), in `cwd`,
 * with no input; in the cloud in bubblewrap, through the runner's command launcher (RUN-16). Elsewhere than Windows it leads a process group of its own, so the timeout and a
 * stopped turn end whatever it left running too. Each stream keeps a little more than one
 * output's cap; the rest is read and dropped.
 *
 * The result does not wait for what the command left running in the background: once the shell
 * has exited and its output has been quiet for `QUIET_AFTER_EXIT_MS`, the run ends without the
 * rest. Such a process can keep the output open: `sleep 5 &` writes to it, and on Windows every
 * process cmd.exe starts inherits it, `start /b` with its output sent to `nul` too.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { SKILL_SHELL_OUTPUT_MAX_CHARS, SKILL_SHELL_TIMEOUT_MS, type SkillShellRunResult } from './skill-shell.ts';
import { getCommandLauncher, type LaunchPlan } from '../sandbox/command-launcher.ts';
import { withoutDeniedEnv } from '../sandbox/command-env.ts';
import { sessionSecretMask } from '../agent/secret-output.ts';
import { SandboxUnavailableError } from '../sandbox/session-sandbox.ts';
import { isSandboxForced } from '../sandbox/settings.ts';

/** Why a skill's command does not run in the cloud when the runner set no launcher. */
export const SKILL_SHELL_NO_LAUNCHER = 'Commands run only in the sandbox in the cloud, and the sandbox is not set up.';

export interface SkillShellProcessOptions {
  command: string;
  cwd: string;
  timeoutMs?: number;
  /** Ends the command early (the turn stopped). */
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

/** How long the output must stay quiet after the shell exited before the run ends without the rest. */
const QUIET_AFTER_EXIT_MS = 250;
/** How often it is looked at: each look is a turn of the event loop, which reads what is waiting first. */
const QUIET_CHECK_MS = 50;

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
  const stopped = { stdout: '', stderr: 'Stopped before it ran.', exitCode: 1 };
  if (signal?.aborted) return stopped;
  const windows = process.platform === 'win32';
  // In the cloud (RUN-16) it runs in bubblewrap through the runner's launcher, without the runner's variables; with
  // the forced mode on and no launcher it does not run. The desktop sets neither.
  const launcher = getCommandLauncher();
  let plan: LaunchPlan | undefined;
  if (launcher) {
    try {
      plan = await launcher({ command, shell: true, cwd, env: withoutDeniedEnv(options.env ?? process.env), purpose: 'other' });
    } catch (error) {
      return { stdout: '', stderr: error instanceof Error ? error.message : String(error), exitCode: 1 };
    }
  } else if (isSandboxForced()) {
    return { stdout: '', stderr: new SandboxUnavailableError(SKILL_SHELL_NO_LAUNCHER).message, exitCode: 1 };
  }
  // A stop that came while the sandbox was made is not heard again
  if (signal?.aborted) return stopped;
  let child: ChildProcess;
  try {
    const spawnOptions = { cwd, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], detached: !windows, windowsHide: true };
    child = plan
      ? spawn(plan.file, plan.args, { ...spawnOptions, env: plan.env })
      : spawn(command, { ...spawnOptions, env: options.env ?? process.env, shell: true });
  } catch (error) {
    return { stdout: '', stderr: error instanceof Error ? error.message : String(error), exitCode: 1 };
  }

  const stdout = keep();
  const stderr = keep();
  let chunks = 0;
  child.stdout?.on('data', (chunk: Buffer) => { chunks++; stdout.add(chunk); });
  child.stderr?.on('data', (chunk: Buffer) => { chunks++; stderr.add(chunk); });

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
    let quietCheck: ReturnType<typeof setInterval> | undefined;
    const settle = (code: number | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(quietCheck);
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
    // The shell is done; what it left in the background may still hold the output open (see above)
    child.on('exit', (code) => {
      if (settled) return;
      let seen = chunks;
      let quietFor = 0;
      quietCheck = setInterval(() => {
        if (chunks !== seen) {
          seen = chunks;
          quietFor = 0;
          return;
        }
        quietFor += QUIET_CHECK_MS;
        if (quietFor < QUIET_AFTER_EXIT_MS) return;
        child.stdout?.destroy();
        child.stderr?.destroy();
        settle(code ?? undefined);
      }, QUIET_CHECK_MS);
    });
  });

  // Whatever it left behind in its group ends with it
  if (!windows && child.pid && !timedOut) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // Nothing left
    }
  }

  // What it printed goes into the prompt: secrets by their names
  const mask = sessionSecretMask(options.env ?? process.env) ?? ((text: string) => text);
  return {
    stdout: mask(stdout.value()),
    stderr: spawnError ? spawnError.message : mask(stderr.value()),
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(timedOut ? { timedOut: true } : {}),
  };
}
