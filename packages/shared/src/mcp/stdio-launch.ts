/**
 * A stdio MCP server with no session sandbox, in the cloud (RUN-16 step 5).
 *
 * A session's stdio servers run in its `SessionSandbox` (`mcp-pool.ts`, the forced settings turn `mcpServers` on).
 * The others have none: a server's test (`validation.ts`), and the pools made without sandbox options (Settings'
 * MCP servers, pages). In the cloud they start through the runner's command launcher (bubblewrap, the runner's
 * files hidden, no `NEXGILE_RUNNER_*` variable), in a folder of their own; with the forced mode on and no launcher
 * they do not start at all. On the desktop (no launcher, no forced mode) the spec comes back as it was.
 *
 * In the sandbox the home folder is read only and `/tmp` is the sandbox's own, so a server that installs its package
 * on first start (`uvx`, `npx`) keeps its cache and tools there (`SANDBOX_TOOL_CACHE_ENV`, WEB-16 step 8) unless its
 * own environment says otherwise.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCommandLauncher } from '../sandbox/command-launcher.ts';
import { SandboxUnavailableError } from '../sandbox/session-sandbox.ts';
import { isSandboxForced } from '../sandbox/settings.ts';

export interface StdioSpec {
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Where the server runs, when its config says: the folder whose mcp.json declares it. */
  cwd?: string;
}

export const MCP_NO_LAUNCHER_MESSAGE = 'Local MCP servers run only in the sandbox in the cloud, and the sandbox is not set up.';

/**
 * Where package runners keep their cache and tools inside the sandbox: its private `/tmp`, writable for the server
 * and gone with the sandbox. `uv` and `uvx` follow the XDG folders; npm has its own variable.
 */
export const SANDBOX_TOOL_CACHE_ENV: Readonly<Record<string, string>> = {
  XDG_CACHE_HOME: '/tmp/.cache',
  XDG_DATA_HOME: '/tmp/.local/share',
  npm_config_cache: '/tmp/.npm',
};

/** `env` with `SANDBOX_TOOL_CACHE_ENV` for each variable it does not set itself. */
export function withSandboxToolCache(env: Record<string, string>): Record<string, string> {
  return { ...SANDBOX_TOOL_CACHE_ENV, ...env };
}

let launchFolder: string | null = null;

/** An empty folder of this process's for servers that have no folder of their own. */
function ownFolder(): string {
  launchFolder ??= mkdtempSync(join(tmpdir(), 'nexgile-mcp-'));
  return launchFolder;
}

/**
 * The spec to start: through the launcher when one is set; unchanged without one on the desktop. Throws
 * `SandboxUnavailableError` in forced mode without a launcher, and whatever the launcher throws.
 * The server's folder (writable inside the sandbox) is the spec's own, then `cwd`, then an empty folder of this
 * process's.
 */
export async function launchStdioServer(spec: StdioSpec, opts: { cwd?: string; sessionId?: string; env?: NodeJS.ProcessEnv } = {}): Promise<StdioSpec> {
  const launcher = getCommandLauncher();
  if (!launcher) {
    if (isSandboxForced(opts.env ?? process.env)) throw new SandboxUnavailableError(MCP_NO_LAUNCHER_MESSAGE);
    return spec;
  }
  const plan = await launcher({
    command: spec.command,
    args: spec.args,
    cwd: spec.cwd || opts.cwd || ownFolder(),
    env: withSandboxToolCache(spec.env),
    purpose: 'mcp',
    ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
    // The transports put the process limits in front themselves
    limitsApplied: true,
  });
  return { command: plan.file, args: plan.args, env: plan.env };
}
