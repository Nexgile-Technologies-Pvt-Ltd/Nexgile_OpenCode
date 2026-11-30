/**
 * The Pi bash tool, run through the session sandbox (issue #11).
 *
 * Pi still starts the shell and handles output, timeouts and aborts; the
 * command it runs is wrapped so that it executes inside the session's sandbox
 * (bubblewrap, sandbox-exec or WSL2) under the network policy from Settings.
 *
 * In the cloud (RUN-16) the subprocess is told which of its variables its
 * commands must not get (`NEXGILE_COMMAND_ENV_DENY`: the connection's provider
 * variables, such as a Bedrock key); they are left out of every command's
 * environment. The desktop never sets it, so the environment is as before.
 */

import { createLocalBashOperations, type BashOperations } from '@earendil-works/pi-coding-agent';
import type { SessionSandbox } from '../../shared/src/sandbox/session-sandbox.ts';
import { COMMAND_ENV_DENY_ENV, stripDeniedCommandEnv } from '../../shared/src/sandbox/command-env.ts';

export function createSandboxedBashOperations(
  sandbox: Pick<SessionSandbox, 'wrapShellCommand'>,
  local: BashOperations = createLocalBashOperations(),
): BashOperations {
  return {
    exec: async (command, cwd, options) => {
      const wrapped = await sandbox.wrapShellCommand(command, cwd);
      const base = options.env ?? process.env;
      const stripped = base[COMMAND_ENV_DENY_ENV] !== undefined ? stripDeniedCommandEnv(base) : undefined;
      if (!wrapped.sandboxed) return local.exec(command, cwd, stripped ? { ...options, env: stripped } : options);
      return local.exec(wrapped.command, cwd, {
        ...options,
        env: { ...(stripped ?? base), ...wrapped.env },
      });
    },
  };
}
