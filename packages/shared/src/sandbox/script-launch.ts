/**
 * How a session's `transform_data` and `script_sandbox` start the script the agent wrote
 * (`SessionToolContext.launchScript`): through RUN-16's launcher when the host set one (the cloud runner's bubblewrap),
 * with no network, no secret of the workspace and only the session's data folder writable; refused when the sandbox is
 * forced and there is none; null on the desktop, where the tool starts the script itself.
 */
import { mkdirSync } from 'node:fs';
import type { ScriptLaunch, ScriptLaunchRequest } from '@nexgile/session-tools-core';
import { withoutDeniedEnv } from './command-env.ts';
import { getCommandLauncher } from './command-launcher.ts';
import { SandboxUnavailableError } from './session-sandbox.ts';
import { isSandboxForced } from './settings.ts';

/** What the workspace starts by itself: a script of an automation or of a page, and the small program that writes a page's data. */
export interface WorkspaceScript {
  command: string;
  args: string[];
  env: Readonly<Record<string, string>>;
  /** Read-only, but for `writable`. */
  cwd: string;
  /** Folders, which are made when they are not there. */
  writable: string[];
  network?: 'blocked';
}

/**
 * How such a script starts in a cloud workspace: in the sandbox, as every command does. What it is came from an agent, or from a repository, and beside the runner
 * it would read the runner's token and what each person keeps for themselves. Null on a person's own computer, where the caller starts it itself. `release` takes
 * its folders away again.
 */
export async function launchWorkspaceScript(script: WorkspaceScript): Promise<(ScriptLaunch & { release: () => void }) | null> {
  const launcher = getCommandLauncher();
  if (!launcher) {
    if (isSandboxForced()) throw new SandboxUnavailableError(SCRIPT_NO_LAUNCHER);
    return null;
  }
  const of = { purpose: 'script' as const, sessionId: `script-${crypto.randomUUID().slice(0, 12)}` };
  for (const folder of script.writable) mkdirSync(folder, { recursive: true });
  const { command, args, cwd, writable, network } = script;
  const plan = await launcher({ ...of, command, args, cwd, cwdReadOnly: true, readable: [cwd], writable, env: withoutDeniedEnv(script.env), ...(network ? { network } : {}) });
  return { command: plan.file, args: plan.args, env: plan.env, release: () => launcher.release?.(of) };
}

export const SCRIPT_NO_LAUNCHER = 'Scripts run only in the sandbox in the cloud, and the sandbox is not set up.';

export async function launchAgentScript(sessionId: string, request: ScriptLaunchRequest): Promise<ScriptLaunch | null> {
  const launcher = getCommandLauncher();
  if (!launcher) {
    if (isSandboxForced()) throw new SandboxUnavailableError(SCRIPT_NO_LAUNCHER);
    return null;
  }
  const plan = await launcher({
    command: request.command,
    args: request.args,
    cwd: request.cwd,
    env: withoutDeniedEnv(request.env),
    purpose: 'script',
    sessionId,
    readable: request.readable,
    network: 'blocked',
  });
  return { command: plan.file, args: plan.args, env: plan.env };
}
