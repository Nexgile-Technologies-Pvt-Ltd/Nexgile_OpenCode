/**
 * Resources and scopes (HND-06 step 1).
 *
 * | Resource identifier          | What it protects                        | Who may get it          |
 * |------------------------------|-----------------------------------------|-------------------------|
 * | `<PLATFORM_PUBLIC_URL>/mcp`  | the Specs MCP endpoint (HND-01)         | every client            |
 * | `<PLATFORM_PUBLIC_URL>/api`  | the REST API (platform-client calls)    | first-party clients     |
 * | `<PLATFORM_PUBLIC_URL>/gateway` | the runner gateway (HND-05)          | `nexgile-desktop-cloud` |
 *
 * Identifiers are compared after removing trailing slashes; a fragment is refused. A request without `resource` gets
 * `/mcp` (some clients do not send it), counted by `oauth_resource_defaulted_total`. Rows store the path (`/mcp`), so
 * they do not change with the public URL.
 *
 * Scopes: `specs:read`, `specs:write`, `workspaces:connect`, `skills:read`, `skills:write` and those of Cowork (`OAUTH_SCOPES` of
 * src/authz/scopes.ts). A request without `scope` gets `specs:read` and `specs:write` (`DEFAULT_OAUTH_SCOPES`).
 * `workspaces:connect` (HND-05: a gateway token's scope) and the Skills Library's two (SAG-03) are given only to a
 * first-party client that names them; another client naming one is refused with `invalid_scope`. The gateway resource is in the first-party client's row only (migration 0077).
 */
import { DEFAULT_OAUTH_SCOPES, FIRST_PARTY_ONLY_OAUTH_SCOPES, OAUTH_RESOURCE_PATHS, OAUTH_SCOPES, type OAuthClientKind, type OAuthResourcePath, type OAuthScope } from '@nexgile/platform-client'

/** The resources a client of each kind may be given (a first-party client's row may list more, HND-05's gateway). */
export function defaultAllowedResources(kind: OAuthClientKind): OAuthResourcePath[] {
  return kind === 'first_party' ? ['/mcp', '/api'] : ['/mcp']
}

/** `<public URL><path>`: the identifier of a resource of this server. */
export function resourceUrl(publicUrl: string, path: string): string {
  return `${publicUrl.replace(/\/+$/, '')}${path}`
}

/** The identifier as compared: an absolute http(s) URL without its trailing slashes; null with a fragment, user info or not a URL. */
export function normalizeResource(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048 || raw.includes('#')) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${url.search}`
}

/** The path of one of this server's resources that `raw` names, or null. */
export function resourcePathOf(publicUrl: string, raw: string): OAuthResourcePath | null {
  const normal = normalizeResource(raw)
  if (normal === null) return null
  const base = normalizeResource(publicUrl)
  if (base === null) return null
  for (const path of OAUTH_RESOURCE_PATHS) if (normal === `${base}${path}`) return path
  return null
}

export type ResourceResolution = { ok: true; resources: OAuthResourcePath[]; defaulted: boolean } | { ok: false; error: 'invalid_target'; description: string }

/**
 * The resources of an authorization request: each `resource` parameter must be one of this server's and allowed for
 * the client (`invalid_target`, RFC 8707). Several are allowed (a first-party client asks for `/mcp` and `/api` at
 * once); repeats count once. None: `/mcp`, with `defaulted` set.
 */
export function resolveResources(publicUrl: string, requested: readonly string[], allowed: readonly string[]): ResourceResolution {
  if (requested.length === 0) {
    if (!allowed.includes('/mcp')) return { ok: false, error: 'invalid_target', description: 'Send the resource this client may use.' }
    return { ok: true, resources: ['/mcp'], defaulted: true }
  }
  if (requested.length > 10) return { ok: false, error: 'invalid_target', description: 'Too many resource parameters.' }
  const out: OAuthResourcePath[] = []
  for (const raw of requested) {
    const path = resourcePathOf(publicUrl, raw)
    if (path === null) return { ok: false, error: 'invalid_target', description: 'The resource is not one of this server, or it has a fragment.' }
    if (!allowed.includes(path)) return { ok: false, error: 'invalid_target', description: 'This client may not ask for this resource.' }
    if (!out.includes(path)) out.push(path)
  }
  return { ok: true, resources: out, defaulted: false }
}

export type ScopeResolution = { ok: true; scopes: OAuthScope[] } | { ok: false; error: 'invalid_scope'; description: string }

/**
 * The `scope` parameter: space-separated known scopes, each once (in registry order); empty or absent gives
 * `DEFAULT_OAUTH_SCOPES`. With `clientKind` (an authorization request), a first-party-only scope is refused for any
 * other kind of client; without it (a refresh that narrows its grant's scopes) every known scope is read.
 */
export function resolveScopes(scope: string | null | undefined, clientKind?: OAuthClientKind): ScopeResolution {
  const names = (scope ?? '').split(' ').filter((s) => s.length > 0)
  if (names.length === 0) return { ok: true, scopes: [...DEFAULT_OAUTH_SCOPES] }
  if (names.length > 20) return { ok: false, error: 'invalid_scope', description: 'Too many scopes.' }
  for (const n of names) {
    if (!(OAUTH_SCOPES as readonly string[]).includes(n)) return { ok: false, error: 'invalid_scope', description: `Unknown scope "${n.slice(0, 40)}".` }
    if (clientKind !== undefined && clientKind !== 'first_party' && (FIRST_PARTY_ONLY_OAUTH_SCOPES as readonly string[]).includes(n)) {
      return { ok: false, error: 'invalid_scope', description: `Only Nexgile's own apps may ask for "${n}".` }
    }
  }
  return { ok: true, scopes: OAUTH_SCOPES.filter((s) => names.includes(s)) }
}

/** A scope list as the `scope` parameter writes it. */
export function scopeString(scopes: readonly string[]): string {
  return OAUTH_SCOPES.filter((s) => scopes.includes(s)).join(' ')
}
