import { CONFIG_DIR } from '../../config/paths.ts';
import { isSandboxForced, SANDBOX_DATABASE_ENV, SANDBOX_SERVICES_ENV } from '../../sandbox/settings.ts';
import { databaseOf } from '../../sandbox/side-services.ts';
import { SANDBOX_APART_ENV } from '../../sandbox/system-tree.ts';
import { isSessionKeptApart } from '../session-scoped-tool-callback-registry.ts';

/**
 * What the Claude CLI's process gets besides, for the `bwrap` that it finds in the cloud (apps/cloud-runner/src/inner-systems/files.ts): a session that is
 * kept apart gets less than others (sandbox/system-tree.ts), and the commands of a thread work with the thread's own database (MCH-6).
 */
export function cliEnvOverrides(sessionId: string, cwd: string, overrides?: Record<string, string>): Record<string, string> | undefined {
  if (!isSandboxForced()) return overrides;
  if (isSessionKeptApart(sessionId)) return { ...overrides, [SANDBOX_APART_ENV]: '1' };
  return process.env[SANDBOX_SERVICES_ENV] ? { ...overrides, [SANDBOX_DATABASE_ENV]: databaseOf(cwd, CONFIG_DIR) } : overrides;
}
