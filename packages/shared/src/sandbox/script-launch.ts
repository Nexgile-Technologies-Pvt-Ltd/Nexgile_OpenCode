/**
 * How a session's `transform_data` and `script_sandbox` start the script the agent wrote
 * (`SessionToolContext.launchScript`): through RUN-16's launcher when the host set one (the cloud runner's bubblewrap),
 * with no network, no secret of the workspace and only the session's data folder writable; refused when the sandbox is
 * forced and there is none; null on the desktop, where the tool starts the script itself.
 */
import type { ScriptLaunch, ScriptLaunchRequest } from '@nexgile/session-tools-core';
import { withoutDeniedEnv } from './command-env.ts';
import { getCommandLauncher } from './command-launcher.ts';
import { SandboxUnavailableError } from './session-sandbox.ts';
import { isSandboxForced } from './settings.ts';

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
