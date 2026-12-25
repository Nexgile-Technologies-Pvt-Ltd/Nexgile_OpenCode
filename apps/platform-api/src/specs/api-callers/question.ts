/** What is looked for of an API, in code and in logs (IMP-4): the routes and field names of its contract as it is now, and those of what clients have. */
import type { ApiSurface, SurfaceRoute } from '@nexgile/spec-model/contracts/surface'
import { API_CALL_METHODS, API_CALLS_LIMITS, type ApiCallsRequest } from '@nexgile/shared/protocol'
import { ApiError } from '../../http/errors.ts'
import { contractSides, surfaceOf, type Compared, type ContractsEnv } from '../contracts/compare.ts'
import { shaOf } from '../contracts/texts.ts'

export interface ApiSurfaces {
  contract: Compared
  /** Null for a contract that cannot be read. */
  now: ApiSurface | null
  /** Of what clients have; null where there is nothing, or it cannot be read. */
  before: ApiSurface | null
}

/** The contract as it is now. What clients have is left out where it cannot be read: then only today's is known. */
export async function apiSurfaces(env: ContractsEnv, orgId: string, userId: string | null, documentId: string): Promise<ApiSurfaces> {
  let sides
  try {
    sides = await contractSides(env, orgId, userId, documentId, 'last')
  } catch (err) {
    if (!(err instanceof ApiError) || err.code === 'not_found') throw err
    // the repository's host does not answer, or the release's files are too many: the contract itself is there
    const { host: _, ...local } = env
    sides = await contractSides(local, orgId, userId, documentId, 'approved')
  }
  return { contract: sides.contract, now: await surfaceOf(env, documentId, await sides.after()), before: sides.before && (await surfaceOf(env, documentId, sides.before)) }
}

/** The routes of today, then those that only clients still have. */
export function routesOf({ now, before }: Pick<ApiSurfaces, 'now' | 'before'>): SurfaceRoute[] {
  const routes = new Map((now?.routes ?? []).map((r) => [r.key, r]))
  for (const r of before?.routes ?? []) if (!routes.has(r.key)) routes.set(r.key, r)
  return [...routes.values()]
}

export interface Question {
  request: Omit<ApiCallsRequest, 'repository'>
  /** The keys of the routes that are asked for, in the order of the request. */
  routes: string[]
  /** Another one when the routes or the names of the contract as it is now change. */
  key: string
}

const ASKED: ReadonlySet<string> = new Set(API_CALL_METHODS)
/** Whether code calls the route with this key over HTTP: a channel (`sends orders.created`) is no address. */
export const isAddress = (key: string): boolean => ASKED.has(key.split(' ', 1)[0]!.toLowerCase())
const line = (text: string, max: number) => (text.length > 0 && text.length <= max && !/\p{Cc}/u.test(text) ? [text] : [])
const unique = (values: string[], max: number) => [...new Set(values)].slice(0, max)

/** The digest by which a look is known to be older than the contract. */
export const surfaceKeyOf = (now: ApiSurface | null): string => shaOf(JSON.stringify([now?.servers ?? [], (now?.routes ?? []).map((r) => [r.key, r.operationId]), [...(now?.fields ?? [])].sort()]))

/** What the runner is asked for. */
export function questionOf(name: string, surfaces: Pick<ApiSurfaces, 'now' | 'before'>): Question {
  const there = [surfaces.now, surfaces.before].filter((s) => s !== null)
  const asked = routesOf(surfaces)
    .filter((r) => isAddress(r.key) && line(r.path, API_CALLS_LIMITS.routeChars).length > 0)
    .slice(0, API_CALLS_LIMITS.routes)
  return {
    request: {
      names: unique([...there.map((s) => s.title), name.replace(/\.(?:openapi|asyncapi)?\.?(?:ya?ml|json)$/i, '')].flatMap((n) => line(n, API_CALLS_LIMITS.nameChars)), API_CALLS_LIMITS.names),
      servers: unique(there.flatMap((s) => s.servers).flatMap((n) => line(n, API_CALLS_LIMITS.nameChars)), API_CALLS_LIMITS.servers),
      routes: asked.map((r) => ({
        method: r.method as ApiCallsRequest['routes'][number]['method'],
        path: r.path,
        operationId: r.operationId === null ? null : (line(r.operationId, API_CALLS_LIMITS.nameChars)[0] ?? null),
        ...(r.numbers ? { numbers: r.numbers.flatMap((n) => line(n, API_CALLS_LIMITS.nameChars)).slice(0, API_CALLS_LIMITS.numbers) } : {}),
      })),
      fields: unique(there.flatMap((s) => s.fields), API_CALLS_LIMITS.fields),
    },
    routes: asked.map((r) => r.key),
    key: surfaceKeyOf(surfaces.now),
  }
}

export async function questionFor(env: ContractsEnv, orgId: string, userId: string | null, documentId: string): Promise<Question> {
  const surfaces = await apiSurfaces(env, orgId, userId, documentId)
  return questionOf(surfaces.contract.name, surfaces)
}
