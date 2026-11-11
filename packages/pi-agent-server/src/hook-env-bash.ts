/**
 * Variables hooks keep for the agent's commands (Claude Code's
 * `CLAUDE_ENV_FILE`, shared `hooks/env-file.ts`): a TaskStart, CwdChanged or
 * FileChanged hook of the session wrote them to its files in
 * `<session folder>/hook-env/`, and every command Pi's shell tool runs after
 * that starts with what they set, whatever shell runs it.
 */

import type { BashOperations } from '@earendil-works/pi-coding-agent';
import { applyHookCommandEnv, hookCommandEnv } from '../../shared/src/hooks/env-file.ts';

export function withHookCommandEnv(operations: BashOperations, getDir: () => string | undefined): BashOperations {
  return {
    exec: async (command, cwd, options) => {
      const base = options.env ?? process.env;
      const extra = await hookCommandEnv(getDir(), cwd, { baseEnv: base }).catch(() => undefined);
      if (!extra) return operations.exec(command, cwd, options);
      return operations.exec(command, cwd, { ...options, env: applyHookCommandEnv(base, extra) });
    },
  };
}
