/**
 * The Pi bash tool, run through the session sandbox (issue #11).
 *
 * Pi still starts the shell and handles output, timeouts and aborts; the
 * command it runs is wrapped so that it executes inside the session's sandbox
 * (bubblewrap, sandbox-exec or WSL2) under the network policy from Settings.
 */

import { createLocalBashOperations, type BashOperations } from '@earendil-works/pi-coding-agent';
import type { SessionSandbox } from '../../shared/src/sandbox/session-sandbox.ts';

export function createSandboxedBashOperations(
  sandbox: Pick<SessionSandbox, 'wrapShellCommand'>,
  local: BashOperations = createLocalBashOperations(),
): BashOperations {
  return {
    exec: async (command, cwd, options) => {
      const wrapped = await sandbox.wrapShellCommand(command, cwd);
      if (!wrapped.sandboxed) return local.exec(command, cwd, options);
      return local.exec(wrapped.command, cwd, {
        ...options,
        env: { ...(options.env ?? process.env), ...wrapped.env },
      });
    },
  };
}
