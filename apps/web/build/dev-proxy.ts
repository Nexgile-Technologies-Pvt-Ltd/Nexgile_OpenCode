/**
 * The paths the web app's development and preview servers hand to the platform instead of the
 * shell (WEB-01). One table, imported by `vite.config.ts` and by WEB-10's `web:serve`, so every
 * server the web app runs behind proxies the same paths.
 *
 * - `/api` and everything under it: platform-api's HTTP calls and the runner gateway WebSocket
 *   (`/api/v1/orgs/:orgId/workspaces/:workspaceId/rpc`, PLT-08 and PLT-13);
 * - `/mcp` and everything under it: HND-01's MCP endpoint;
 * - `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, with
 *   any suffix (`/.well-known/oauth-protected-resource/mcp`): HND-06's metadata documents.
 *
 * Until HND-01 and HND-06 land, platform-api answers those paths with its 404; the shell router
 * never sees them.
 */
import type { ProxyOptions } from 'vite'

/** `/api` and `/mcp`: the word itself, then the end, a slash or a query (not `/apix`, `/mcpx`). */
const PLATFORM_WORD_PATHS = /^\/(?:api|mcp)(?:[/?#]|$)/

/** Path prefixes the platform owns as they are (suffixes allowed). */
export const PLATFORM_PATH_PREFIXES = [
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-authorization-server',
] as const

/** True for a path the platform answers, false for one the web app's shell owns. */
export function isPlatformPath(pathname: string): boolean {
  return PLATFORM_WORD_PATHS.test(pathname) || PLATFORM_PATH_PREFIXES.some(prefix => pathname.startsWith(prefix))
}

/**
 * Vite `server.proxy` entries that send the platform paths to `target` (platform-api), unchanged.
 * Keys that start with `^` are regular expressions for Vite; the others are prefixes.
 */
export function viteProxyEntries(target: string): Record<string, ProxyOptions> {
  return {
    '^/api(?:[/?#]|$)': { target, changeOrigin: true, ws: true },
    '^/mcp(?:[/?#]|$)': { target, changeOrigin: true },
    ...Object.fromEntries(PLATFORM_PATH_PREFIXES.map(prefix => [prefix, { target, changeOrigin: true }])),
  }
}

/** The development runner's WebSocket path on the web app's own origin (WEB-01's dev-runner connection). */
export const DEV_RUNNER_PATH = '/__dev/runner'

/**
 * The development-only proxy of `/__dev/runner` to the headless server (`bun run server:dev`).
 * Only the WebSocket upgrade goes to the server, with the path rewritten to `/`; a page load of
 * `/__dev/runner` stays with the shell (its connection form).
 */
export function devRunnerProxyEntry(target: string): Record<string, ProxyOptions> {
  return {
    [DEV_RUNNER_PATH]: {
      target,
      ws: true,
      changeOrigin: true,
      rewrite: () => '/',
      // HTTP requests (the page itself) are not proxied: Vite serves the shell. Vite calls this for
      // the WebSocket upgrade too, with no response object: that one must go on to the server.
      bypass: (req, res) => (res ? (req.url ?? '/') : undefined),
    },
  }
}
