import { isSandboxForced } from '../../sandbox/settings.ts';
import { SANDBOX_APART_ENV } from '../../sandbox/system-tree.ts';
import { isSessionKeptApart } from '../session-scoped-tool-callback-registry.ts';

/** What the Claude CLI's process gets besides: in the cloud, its `bwrap` gives a session that is kept apart less than others (sandbox/system-tree.ts). */
export function cliEnvOverrides(sessionId: string, overrides?: Record<string, string>): Record<string, string> | undefined {
  return isSandboxForced() && isSessionKeptApart(sessionId) ? { ...overrides, [SANDBOX_APART_ENV]: '1' } : overrides;
}
