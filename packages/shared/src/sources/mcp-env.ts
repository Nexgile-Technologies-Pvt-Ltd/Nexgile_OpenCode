/**
 * Apply the approved-variable `${VAR}` expansion (issue #17, KR-113) to a source's MCP config,
 * with the app's environment and the approved list from config.json.
 *
 * Every path that turns a source's MCP config into a connection goes through here: the session
 * build (SourceServerBuilder), the source_test tool and the Sources page's tool list. References
 * that do not expand are written to the Output panel's MCP channel under the source's name.
 *
 * This only decides what the config's own `${VAR}` references turn into. The separate filtering
 * of sensitive variables a stdio server inherits from the app (BLOCKED_ENV_VARS in
 * ../mcp/client.ts) is unchanged.
 */

import {
  describeMcpEnvIssues,
  expandMcpConfigEnv,
  type McpEnvExpandable,
  type McpEnvIssue,
} from '../config/mcp-env-expansion.ts';
import { getMcpApprovedEnvVars } from '../config/storage/mcp-env-allowlist.ts';
import { getExtraCommandEnv } from '../agent/extra-env.ts';
import { appendOutputLog } from '../output-logs/store.ts';
import { withoutDeniedEnv } from '../sandbox/command-env.ts';
import { debug } from '../utils/debug.ts';

export interface SourceMcpExpansion<T> {
  config: T;
  issues: McpEnvIssue[];
  /** A sentence for logs, tool results and the agent; empty when every reference expanded. */
  message: string;
}

/**
 * Expand the `${VAR}` references in an MCP source config.
 *
 * In the cloud the workspace's secrets are read too (RUN-04): they are never in the runner's own
 * `process.env`, and what the runner keeps from its commands (its session token) is not read here either.
 *
 * @param sourceName - The source's slug or name, for messages and the Output panel.
 * @param approved - The approved list; read from config.json when omitted.
 * @param env - The variables to read; process.env and the workspace's secrets when omitted.
 * @param log - Write the issues to the Output panel (default true).
 */
export function expandSourceMcpEnv<T extends McpEnvExpandable>(
  sourceName: string,
  config: T,
  options: { approved?: readonly string[]; env?: Record<string, string | undefined>; log?: boolean } = {},
): SourceMcpExpansion<T> {
  let approved = options.approved;
  if (!approved) {
    try {
      approved = getMcpApprovedEnvVars();
    } catch (error) {
      // No readable config: nothing is approved, so nothing expands and every reference is reported.
      debug(`[mcp-env] Could not read the approved list: ${error instanceof Error ? error.message : String(error)}`);
      approved = [];
    }
  }
  const result = expandMcpConfigEnv(config, {
    approved,
    env: options.env ?? { ...withoutDeniedEnv(process.env), ...getExtraCommandEnv() },
    caseInsensitiveLookup: process.platform === 'win32',
  });
  const message = result.issues.length > 0 ? describeMcpEnvIssues(sourceName, result.issues) : '';
  if (message && options.log !== false && !loggedRecently(sourceName, message)) {
    debug(`[mcp-env] ${message}`);
    try {
      appendOutputLog({ channel: 'mcp', level: 'warn', source: sourceName, message });
    } catch {
      // The Output panel is best-effort.
    }
  }
  return { ...result, message };
}

/** One connection builds the config more than once; log the same warning once per few seconds. */
const LOG_REPEAT_MS = 5000;
const lastLogged = new Map<string, { message: string; at: number }>();

function loggedRecently(sourceName: string, message: string): boolean {
  const now = Date.now();
  const last = lastLogged.get(sourceName);
  if (last && last.message === message && now - last.at < LOG_REPEAT_MS) return true;
  lastLogged.set(sourceName, { message, at: now });
  return false;
}
