/**
 * The sign-in of a remote MCP server that an mcp.json declares.
 *
 * The files of Cursor, VS Code, Claude Code and a project's own `.nexgile/mcp.json` have no word for "this server
 * needs a sign-in": a client learns it when the server answers 401 and publishes where to sign in (MCP
 * authorization, RFC 9728 and RFC 8414). `adoptServerSignIn` does that step: from then on the source is an OAuth
 * source like one that was set up by hand, so its page, Settings → MCP Servers and a chat offer the sign-in, and
 * its token is renewed and revoked. `keepSignIn` carries it through each reading of the file.
 */

import { discoverOAuthMetadata } from '../auth/oauth.ts';
import { isSignInError } from '../mcp-config/server-error.ts';
import { debug } from '../utils/debug.ts';
import { deleteCredentialBestEffort, loadSourceConfig, saveSourceConfig } from './storage.ts';
import type { FolderSourceConfig, LoadedSource, McpSourceConfig } from './types.ts';

function remoteUrl(mcp: McpSourceConfig | undefined): string | undefined {
  return mcp && mcp.transport !== 'stdio' && mcp.url ? mcp.url.trim().replace(/\/+$/, '') : undefined;
}

/** Whether nobody said how to sign in to this remote server, and it is not given a key of its own. */
function signInUnknown(mcp: McpSourceConfig | undefined): mcp is McpSourceConfig & { url: string } {
  if (!mcp || !remoteUrl(mcp) || mcp.authType !== undefined || mcp.headerNames?.length) return false;
  return !Object.keys(mcp.headers ?? {}).some(name => name.toLowerCase() === 'authorization');
}

/** `found`: the source needs its sign-in now. `none`: the server refuses and offers none. `null`: no question of a sign-in. */
export type ServerSignInAnswer = 'found' | 'none' | null;

const running = new Map<string, Promise<ServerSignInAnswer>>();

/**
 * `error` is what the server answered. When it asks for a sign-in and offers one, the source becomes an OAuth source
 * that needs it. A server that offers none may want a key, which goes under `headers` (`NO_SIGN_IN_FOUND` says so).
 * Nothing is asked for another failure, or when somebody said already how one signs in.
 */
export function adoptServerSignIn(source: LoadedSource, error: string | undefined): Promise<ServerSignInAnswer> {
  const { mcp, slug } = source.config;
  if (source.config.type !== 'mcp' || !signInUnknown(mcp) || !isSignInError(error)) return Promise.resolve(null);
  const key = `${source.workspaceRootPath}\u0000${slug}\u0000${mcp.url}`;
  let work = running.get(key);
  if (!work) {
    work = adopt(source.workspaceRootPath, slug, mcp.url).finally(() => running.delete(key));
    running.set(key, work);
  }
  return work;
}

async function adopt(workspaceRootPath: string, slug: string, url: string): Promise<ServerSignInAnswer> {
  try {
    if (!(await discoverOAuthMetadata(url, message => debug(`[server-sign-in] ${slug}: ${message}`)))) return 'none';
    // Read again: the file may have been changed while the server was asked
    const config = loadSourceConfig(workspaceRootPath, slug);
    if (!config || config.mcp?.url !== url || !signInUnknown(config.mcp)) return null;
    saveSourceConfig(workspaceRootPath, {
      ...config,
      mcp: { ...config.mcp, authType: 'oauth' },
      isAuthenticated: false,
      connectionStatus: 'needs_auth',
      connectionError: undefined,
    });
    return 'found';
  } catch (error) {
    debug(`[server-sign-in] ${slug}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Whether both are the same server with the same way to sign in, so that one sign-in is good for both. */
export function sharesSignIn(before: McpSourceConfig | undefined, next: McpSourceConfig | undefined): boolean {
  if (!before || !next || remoteUrl(before) !== remoteUrl(next)) return false;
  return next.authType === before.authType || (next.authType === undefined && before.authType === 'oauth');
}

/**
 * What a source keeps of its sign-in when its file is read again. The same server with the same way to sign in keeps
 * everything, with the way that was found when the file does not say one. Another address under the same name is
 * another server: it never gets the token of the one before, so the sign-in is forgotten.
 */
export function keepSignIn(
  workspaceRootPath: string,
  current: FolderSourceConfig | undefined,
  built: FolderSourceConfig,
): Partial<FolderSourceConfig> {
  if (!current?.mcp || !built.mcp) return {};
  const before = current.mcp.authType;
  const declared = built.mcp.authType;
  if (sharesSignIn(current.mcp, built.mcp)) {
    return declared === before ? {} : { mcp: { ...built.mcp, authType: before } };
  }
  if (before === 'oauth' || before === 'bearer') deleteCredentialBestEffort(workspaceRootPath, current);
  return { isAuthenticated: undefined, connectionStatus: undefined, connectionError: undefined };
}
