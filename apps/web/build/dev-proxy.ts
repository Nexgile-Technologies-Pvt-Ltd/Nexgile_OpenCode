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
 * - `/.well-known/openid-configuration` and `/.well-known/jwks.json`: what a customer's cloud reads to check our tokens (MCH-13).
 *
 * Until HND-01 lands, platform-api answers `/mcp` with its 404; the shell router never sees it.
 */
import type { ProxyOptions } from 'vite'

const id = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
// createWebHost adds a fresh W3C traceparent on every handshake. Permit
// only this optional query and remove it for the local workspace lookup.
const sharedRpc = `^/api/v1/orgs/${id}/workspaces/${id}/rpc(?:[?]traceparent=00-[0-9a-f]{32}-[0-9a-f]{16}-[01][0-9a-f])?$`
const sharedTarget = 'https://app.staging.nexgileaidynamics.com'

/**
 * Opt-in development gateway for a shared, running Cowork workspace. Both
 * servers authenticate the same session in the shared DB. Enforce same origin
 * here, before Vite maps the local origin and cookie name to the TLS upstream.
 * Never forward arbitrary cookies, bearer credentials or a client-selected URL.
 */
export function sharedFlyProxyEntry(port: number, api: string): Record<string, ProxyOptions> {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(api)) throw new Error('Expected a loopback platform API')
  return {
    [sharedRpc]: {
      target: sharedTarget,
      changeOrigin: true,
      secure: true,
      ws: true,
      rewriteWsOrigin: true,
      async bypass(req, res) {
        const { host, origin, cookie, upgrade } = req.headers
        if (res || req.method !== 'GET' || upgrade?.toLowerCase() !== 'websocket' ||
          req.socket.remoteAddress !== '127.0.0.1' ||
          (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) || origin !== `http://${host}` ||
          !req.url || !new RegExp(sharedRpc).test(req.url)) return false
        const site = req.headers['sec-fetch-site']
        if (site && site !== 'same-origin') return false
        const sessions = cookie?.split(';').map(c => c.trim()).filter(c => c.startsWith('nexgile_session='))
        if (sessions?.length !== 1 || !/^nexgile_session=[\w-]{43}$/.test(sessions[0]!)) return false
        const session = sessions[0]!
        try {
          const response = await fetch(api + req.url.slice(0, req.url.lastIndexOf('/rpc')), {
            headers: { cookie: session }, signal: AbortSignal.timeout(15_000), redirect: 'error',
          })
          if (!response.ok) return false
          const { workspace } = await response.json()
          if (workspace?.myAccess !== 'owner' || !workspace.cowork?.canRun || workspace.owner?.left ||
            workspace.state !== 'running' || workspace.desiredState !== 'running' || workspace.repositories?.length !== 0) return false
        } catch {
          return false
        }
        const allowed = ['host', 'origin', 'upgrade', 'connection', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions', 'user-agent', 'sec-fetch-site']
        for (const key of Object.keys(req.headers)) if (!allowed.includes(key)) delete req.headers[key]
        req.headers.cookie = `__Host-${session}`
      },
    },
  }
}

/** `/api` and `/mcp`: the word itself, then the end, a slash or a query (not `/apix`, `/mcpx`). */
const PLATFORM_WORD_PATHS = /^\/(?:api|mcp)(?:[/?#]|$)/

/** Path prefixes the platform owns as they are (suffixes allowed). */
export const PLATFORM_PATH_PREFIXES = [
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-authorization-server',
  '/.well-known/openid-configuration',
  '/.well-known/jwks.json',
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
