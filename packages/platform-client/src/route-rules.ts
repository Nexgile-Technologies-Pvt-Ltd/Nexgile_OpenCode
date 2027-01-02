/**
 * The route rules every route of `ROUTES` follows (plan conventions in #367, "Routes and APIs"). `test/routes.test.ts`
 * runs `routeRuleProblems(ROUTES, …)` and fails naming each route that breaks one; the platform-api binder checks the
 * structural part again at startup (`scope`, the organisation path, `idempotency` on create routes).
 *
 * 1. Public paths start with `/api/v1/`, except `/healthz`, `/readyz`, `/mcp` and the OAuth discovery documents
 *    (all `scope: 'none'`). No path starts with `/v1/`.
 * 2. `scope: 'org'` ⇔ the path starts with `/api/v1/orgs/:orgId/` or is `/api/v1/orgs/:orgId`. A route that is not
 *    `org` and has a body or query field named `orgId` breaks the rule unless it is listed as an exemption.
 * 3. `runner` routes live under `/internal/v1/runner/` with no `:orgId` or `:workspaceId` (the credential names the
 *    workspace); `operator` routes under `/internal/v1/ops/`. Other internal-listener paths need an exemption.
 * 4. Every `POST` answering 201 or 202 declares `idempotency`; `'supported'` only on a route that changes something and has a
 *    JSON response, and not on a `DELETE` that answers nothing (204); `{ refuse }` needs a reason. `repeatable` is for a route that changes something and takes no key.
 * 5. A route of Studio (`studio.…`) takes a token with exactly one right of `STUDIO_SCOPES` or `STUDIO_AUDIT_SCOPE`, or says why only people reach it
 *    (`peopleOnly`), and never both (OPN-1).
 * 6. Ids are unique and look like `<area>.<verb>`; no two routes share a method and path; every path parameter has
 *    a schema.
 */
import type { z } from 'zod'
import { isNonJsonResponse, pathParamNames, ROUTE_SCOPES, UNSAFE_METHODS, type AnyRouteDef, type RouteTable } from './define.ts'
import { STUDIO_AUDIT_SCOPE, STUDIO_PEOPLE_ONLY, STUDIO_SCOPES } from './schemas/studio-rights.ts'

/** Public paths outside `/api/v1/` (each fixed by a standard or by load balancers). */
export const NON_API_PUBLIC_PATHS: Readonly<Record<string, string>> = {
  '/healthz': 'liveness probe (PLT-01)',
  '/readyz': 'readiness probe (PLT-01)',
  '/mcp': 'MCP endpoint (HND-01)',
  '/.well-known/oauth-authorization-server': 'RFC 8414 fixes this path (HND-06)',
  '/.well-known/openid-configuration': 'OpenID Connect Discovery 1.0 fixes this path (MCH-13)',
  '/.well-known/jwks.json': 'the keys beside it (MCH-13)',
  '/.well-known/oauth-protected-resource/mcp': 'RFC 9728 fixes this path (HND-06)',
  '/.well-known/oauth-protected-resource/api': 'RFC 9728 fixes this path (HND-06)',
  '/.well-known/oauth-protected-resource/gateway': 'RFC 9728 fixes this path (HND-05)',
}

export interface RouteRuleExemptions {
  /** Route ids that are not `org` but take an `orgId` field, with the reason (for example choosing the current organisation). */
  orgIdField?: Readonly<Record<string, string>>
  /** Internal-listener paths that are neither runner nor operator routes (`/metrics`, `/internal/v1/jwks.json`), with the reason. */
  internalPaths?: Readonly<Record<string, string>>
}

export interface RouteRuleProblem {
  routeId: string
  rule: 'id' | 'path' | 'studio' | 'scope' | 'org_id_field' | 'runner' | 'operator' | 'internal' | 'idempotency' | 'duplicate' | 'params'
  message: string
}

const ROUTE_ID = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9_]*)+$/
const MAX_REASON = 300
const ORG_PREFIX = '/api/v1/orgs/:orgId'

function isReason(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_REASON
}

interface ZodLike {
  _zod?: { def?: { type?: string; shape?: Record<string, unknown>; innerType?: unknown; in?: unknown; options?: unknown[] } }
}

/** The keys of an object schema (through optional, nullable, default, pipe and union); null when not an object. */
export function objectKeys(schema: z.ZodType | undefined): string[] | null {
  const seen = new Set<unknown>()
  const walk = (s: unknown): string[] | null => {
    if (!s || seen.has(s)) return null
    seen.add(s)
    const def = (s as ZodLike)._zod?.def
    switch (def?.type) {
      case 'object':
        return Object.keys(def.shape ?? {})
      case 'optional':
      case 'nullable':
      case 'default':
      case 'prefault':
      case 'readonly':
      case 'catch':
        return walk(def.innerType)
      case 'pipe':
        return walk(def.in)
      case 'union': {
        const keys = new Set<string>()
        let any = false
        for (const option of def.options ?? []) {
          const k = walk(option)
          if (k) {
            any = true
            for (const key of k) keys.add(key)
          }
        }
        return any ? [...keys] : null
      }
      default:
        return null
    }
  }
  return walk(schema)
}

/** True when the route's path is in the organisation tree. */
export function isOrgPath(path: string): boolean {
  return path === ORG_PREFIX || path.startsWith(`${ORG_PREFIX}/`)
}

/** The structural rules of one route (also run by the platform-api binder at startup). */
export function structuralRouteProblems(route: AnyRouteDef): RouteRuleProblem[] {
  const out: RouteRuleProblem[] = []
  const add = (rule: RouteRuleProblem['rule'], message: string) => out.push({ routeId: route.id, rule, message })
  if (!ROUTE_SCOPES.includes(route.scope)) {
    add('scope', `scope must be 'org', 'user' or 'none' (got ${JSON.stringify(route.scope)})`)
  } else if (route.scope === 'org' && !isOrgPath(route.path)) {
    add('scope', `is scope 'org', so its path must start with ${ORG_PREFIX}/ (got ${route.path})`)
  } else if (route.scope !== 'org' && isOrgPath(route.path)) {
    add('scope', `path ${route.path} is in the organisation tree, so its scope must be 'org'`)
  }
  if (/^\/api\/v1\/orgs\/:(?!orgId(?:\/|$))/.test(route.path)) add('scope', `the organisation parameter is named :orgId (got ${route.path})`)
  if (route.id.startsWith('studio.')) {
    const rights: readonly string[] = route.scopes ?? []
    const isRight = route.auth === 'session_or_token' && rights.length === 1 && ([...STUDIO_SCOPES, STUDIO_AUDIT_SCOPE] as readonly string[]).includes(rights[0]!)
    const isForPeople = route.auth === 'session' && rights.length === 0 && (STUDIO_PEOPLE_ONLY as readonly (string | undefined)[]).includes(route.peopleOnly)
    if (!isForPeople && !(isRight && route.peopleOnly === undefined)) {
      add('studio', `is a route of Studio: give it one right for programs (studioRead, studioWrite or studioRelease, or studioAudit for what only auditors read) or say why only people reach it (studioPeople), both of schemas/studio-rights.ts`)
    }
  } else if (route.peopleOnly !== undefined) {
    add('studio', 'has peopleOnly, which is for the routes of Studio')
  }
  const idem = route.idempotency
  if (idem !== undefined) {
    if (idem === 'supported') {
      if (!UNSAFE_METHODS.includes(route.method)) add('idempotency', `idempotency 'supported' is for a route that changes something, not ${route.method}`)
      if (route.method === 'DELETE' && route.status === 204) add('idempotency', `is a DELETE that answers nothing: asked again it says not_found, which is as good, so it takes no key`)
      if (isNonJsonResponse(route.response)) add('idempotency', `idempotency 'supported' needs a JSON response (got ${route.response.kind})`)
    } else if (typeof idem === 'object' && idem !== null && 'byHandler' in idem) {
      if (!isReason(idem.byHandler)) add('idempotency', 'idempotency { byHandler } needs a reason')
      if (route.auth !== 'webhook') add('idempotency', `idempotency { byHandler } is for webhook routes, whose sender deduplicates (got auth ${route.auth})`)
    } else if (!(typeof idem === 'object' && idem !== null && 'refuse' in idem && isReason(idem.refuse))) {
      add('idempotency', "idempotency must be 'supported', { refuse: '<reason>' } or, on a webhook route, { byHandler: '<reason>' }")
    }
  } else if (route.method === 'POST' && (route.status === 201 || route.status === 202)) {
    add('idempotency', `is a POST answering ${route.status}; declare idempotency: 'supported' or { refuse: '<reason>' }`)
  }
  if (route.repeatable && (idem === 'supported' || !UNSAFE_METHODS.includes(route.method))) add('idempotency', `has repeatable, which is for a route that changes something without an Idempotency-Key`)
  return out
}

/** Every rule of the table. An empty list means the table follows the rules. */
export function routeRuleProblems(table: RouteTable, exemptions: RouteRuleExemptions = {}): RouteRuleProblem[] {
  const out: RouteRuleProblem[] = []
  const ids = new Map<string, string>()
  const paths = new Map<string, string>()
  for (const [key, route] of Object.entries(table)) {
    const id = route.id
    const add = (rule: RouteRuleProblem['rule'], message: string) => out.push({ routeId: id, rule, message })

    // 6. ids, duplicates and parameters
    if (key !== id) add('id', `is listed under the key "${key}"; the key must be the route id`)
    if (!ROUTE_ID.test(id)) add('id', 'id must look like "<area>.<verb>" (lower camel case segments)')
    const otherKey = ids.get(id)
    if (otherKey !== undefined) add('duplicate', `id is already used by the route listed as "${otherKey}"`)
    else ids.set(id, key)
    const shape = `${route.method} ${route.path.replace(/:[^/]+/g, ':')}`
    const other = paths.get(shape)
    if (other !== undefined) add('duplicate', `${route.method} ${route.path} is already taken by ${other}`)
    else paths.set(shape, id)
    const names = pathParamNames(route.path)
    if (names.length > 0) {
      const keys = objectKeys(route.params as z.ZodType | undefined)
      if (!keys) add('params', 'has path parameters but no object params schema')
      else for (const name of names) if (!keys.includes(name)) add('params', `path parameter :${name} has no schema in params`)
    }

    // 1. paths
    const internal = route.auth === 'runner' || route.auth === 'operator'
    const listedInternal = isReason(exemptions.internalPaths?.[route.path])
    if (route.path.startsWith('/v1/') || route.path === '/v1') add('path', 'paths start with /api/v1/, never /v1/')
    if (!internal && !route.path.startsWith('/internal/') && !listedInternal) {
      const nonApi = NON_API_PUBLIC_PATHS[route.path]
      if (nonApi !== undefined) {
        if (route.scope !== 'none') add('scope', `${route.path} is a fixed public path; its scope must be 'none'`)
      } else if (!route.path.startsWith('/api/v1/')) {
        add('path', `public paths start with /api/v1/ (got ${route.path})`)
      }
    }

    // 2. scope and orgId fields
    out.push(...structuralRouteProblems(route))
    if (route.scope !== 'org') {
      const fields = [...(objectKeys(route.body as z.ZodType | undefined) ?? []), ...(objectKeys(route.query as z.ZodType | undefined) ?? [])]
      if (fields.includes('orgId') && !isReason(exemptions.orgIdField?.[id])) {
        add('org_id_field', `is scope '${route.scope}' but takes an orgId field; organisation routes live under ${ORG_PREFIX}/ (or list it in route-exemptions.ts with the reason)`)
      }
    }

    // 3. internal routes
    if (route.auth === 'runner') {
      if (!route.path.startsWith('/internal/v1/runner/')) add('runner', 'runner routes live under /internal/v1/runner/')
      if (names.includes('orgId') || names.includes('workspaceId')) add('runner', 'runner routes take the workspace from the runner credential, never from :orgId or :workspaceId')
    } else if (route.auth === 'operator') {
      if (!route.path.startsWith('/internal/v1/ops/')) add('operator', 'operator routes live under /internal/v1/ops/')
    } else if (route.path.startsWith('/internal/') && !listedInternal) {
      add('internal', `${route.path} is under /internal/ but is not a runner or operator route (list it in route-exemptions.ts with the reason)`)
    }
  }
  return out
}

/** One line per problem, for test failures and startup errors. */
export function formatRouteProblems(problems: readonly RouteRuleProblem[]): string {
  return problems.map((p) => `${p.routeId} [${p.rule}]: ${p.message}`).join('\n')
}
