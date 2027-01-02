/**
 * The route rules (src/route-rules.ts) over the real `ROUTES`, and one crafted bad table per rule so each check is
 * known to fire and to name the route.
 */
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { defineRoute, type AnyRouteDef, type RouteTable } from '../src/define.ts'
import { formatRouteProblems, objectKeys, routeRuleProblems, structuralRouteProblems } from '../src/route-rules.ts'
import { ROUTES } from '../src/routes.ts'
import { Id } from '../src/schemas/common.ts'
import { studioPeople, studioRead } from '../src/schemas/studio-rights.ts'
import { ROUTE_EXEMPTIONS } from './route-exemptions.ts'

const ok = z.strictObject({ ok: z.boolean() })
const orgParams = z.strictObject({ orgId: Id })

function route(over: Partial<AnyRouteDef> & { id: string }): AnyRouteDef {
  return defineRoute({ method: 'GET', path: `/api/v1/me/${over.id.replace(/\./g, '-')}`, response: ok, auth: 'session', scope: 'user', ...over } as AnyRouteDef)
}

function table(...routes: AnyRouteDef[]): RouteTable {
  const out: Record<string, AnyRouteDef> = {}
  for (const r of routes) {
    let key = r.id
    while (key in out) key = `${key}#`
    out[key] = r
  }
  return out
}

/** The problems of a table as `routeId [rule]` strings. */
function problems(t: RouteTable): string[] {
  return routeRuleProblems(t, ROUTE_EXEMPTIONS).map((p) => `${p.routeId} [${p.rule}]`)
}

describe('ROUTES', () => {
  test('every route follows the route rules', () => {
    const found = routeRuleProblems(ROUTES, ROUTE_EXEMPTIONS)
    if (found.length > 0) throw new Error(`route rule problems:\n${formatRouteProblems(found)}`)
    expect(found).toEqual([])
  })

  test('every key is the route id, and the health routes are scope none', () => {
    for (const [key, r] of Object.entries(ROUTES)) expect<string>(r.id).toBe(key)
    expect(ROUTES['health.live'].scope).toBe('none')
    expect(ROUTES['health.ready'].scope).toBe('none')
  })

  test('every exemption has a reason and names something that exists', () => {
    for (const [id, reason] of Object.entries(ROUTE_EXEMPTIONS.orgIdField ?? {})) {
      expect(reason.trim().length).toBeGreaterThan(0)
      expect(Object.keys(ROUTES)).toContain(id)
    }
    for (const reason of Object.values(ROUTE_EXEMPTIONS.internalPaths ?? {})) expect(reason.trim().length).toBeGreaterThan(0)
  })
})

/**
 * The names of what gives a right to whoever has it. Another `token` is no secret: beside the `name` of a person it is the name of the API token through which they did it.
 */
const SECRET_NAME = /^(?:token|secret|password|passphrase|credential|cookie|authorization|private_?key|api_?key|\w*(?:Token|Secret|Password|PrivateKey|ApiKey))$/
interface JsonSchema { type?: unknown; enum?: unknown; const?: unknown; anyOf?: JsonSchema[]; properties?: Record<string, JsonSchema> }
const isText = (one: JsonSchema): boolean => (one.type === 'string' && one.enum === undefined && one.const === undefined) || (one.anyOf ?? []).some(isText)
function secretsIn(schema: z.ZodType): string[] {
  const found = new Set<string>()
  const visit = (node: unknown, path: string): void => {
    if (typeof node !== 'object' || node === null) return
    if (Array.isArray(node)) return node.forEach((one) => visit(one, path))
    const { properties, ...rest } = node as JsonSchema
    for (const [name, one] of Object.entries(properties ?? {})) {
      const isName = name === 'token' && properties!.name !== undefined
      if (SECRET_NAME.test(name) && !isName && isText(one)) found.add(`${path}${name}`)
      visit(one, `${path}${name}.`)
    }
    for (const one of Object.values(rest)) visit(one, path)
  }
  visit(z.toJSONSchema(schema, { unrepresentable: 'any' }), '')
  return [...found]
}

describe('the answer that is kept for an Idempotency-Key', () => {
  // it stands in clear text in `idempotency_keys` for a day, where nothing else of the database would show the secret
  test('holds no secret: such a route refuses the key', () => {
    const kept = Object.values<AnyRouteDef>(ROUTES).filter(({ idempotency }) => idempotency === 'supported')
    expect(kept.length).toBeGreaterThan(200)
    const found = kept.flatMap(({ id, response }) => (response instanceof z.ZodType ? secretsIn(response).map((name) => `${id}: ${name}`) : []))
    expect(found, "declare idempotency: { refuse: 'the answer holds …' }").toEqual([])
  })

  test('the check sees a secret wherever it stands, and no name of a token', () => {
    const answer = z.strictObject({
      secretSetAt: z.string(), by: z.strictObject({ id: z.string(), name: z.string().nullable(), token: z.string().optional() }), credential: z.enum(['set', 'none']),
      items: z.array(z.strictObject({ webhookSecret: z.string() })), one: z.union([z.strictObject({ token: z.string().max(20).nullable() }), z.strictObject({ password: z.string() })]),
    })
    expect(secretsIn(answer).sort()).toEqual(['items.webhookSecret', 'one.password', 'one.token'])
  })
})

describe('each rule fires and names the route', () => {
  test('a well-formed table has no problems', () => {
    const good = table(
      route({ id: 'things.list', path: '/api/v1/orgs/:orgId/things', params: orgParams, scope: 'org' }),
      route({ id: 'orgs.get', path: '/api/v1/orgs/:orgId', params: orgParams, scope: 'org' }),
      route({ id: 'orgs.create', method: 'POST', path: '/api/v1/orgs', status: 201, idempotency: 'supported', body: z.strictObject({ name: z.string().max(40) }) }),
      route({ id: 'runner.heartbeat', method: 'POST', path: '/internal/v1/runner/heartbeat', auth: 'runner', scope: 'none' }),
      route({ id: 'ops.drain', method: 'POST', path: '/internal/v1/ops/drain', auth: 'operator', scope: 'none', status: 202, idempotency: { refuse: 'an operator action is never replayed' } }),
      route({ id: 'oauth.metadata', path: '/.well-known/oauth-authorization-server', auth: 'public', scope: 'none' }),
    )
    expect(problems(good)).toEqual([])
  })

  test('two routes with the same id', () => {
    const t = table(route({ id: 'things.get', path: '/api/v1/me/a' }), route({ id: 'things.get', path: '/api/v1/me/b' }))
    const found = routeRuleProblems(t)
    expect(found.some((p) => p.rule === 'duplicate' && p.routeId === 'things.get' && /already used/.test(p.message))).toBe(true)
  })

  test('two routes with the same method and path (parameter names do not matter)', () => {
    const t = table(
      route({ id: 'things.get', path: '/api/v1/orgs/:orgId/things/:thingId', params: z.strictObject({ orgId: Id, thingId: Id }), scope: 'org' }),
      route({ id: 'things.read', path: '/api/v1/orgs/:orgId/things/:id', params: z.strictObject({ orgId: Id, id: Id }), scope: 'org' }),
    )
    expect(problems(t)).toEqual(['things.read [duplicate]'])
    // Another method on the same path is fine.
    const t2 = table(t['things.get']!, route({ id: 'things.delete', method: 'DELETE', path: '/api/v1/orgs/:orgId/things/:thingId', params: z.strictObject({ orgId: Id, thingId: Id }), scope: 'org', status: 204, response: z.undefined() }))
    expect(problems(t2)).toEqual([])
  })

  test('an organisation route without :orgId in its path', () => {
    expect(problems(table(route({ id: 'projects.list', path: '/api/v1/projects', scope: 'org' })))).toEqual(['projects.list [scope]'])
    // The organisation parameter must be named :orgId.
    const named = table(route({ id: 'projects.list', path: '/api/v1/orgs/:org/projects', params: z.strictObject({ org: Id }), scope: 'org' }))
    expect(problems(named)).toContain('projects.list [scope]')
  })

  test('a route in the organisation tree that is not scope org', () => {
    const t = table(route({ id: 'projects.list', path: '/api/v1/orgs/:orgId/projects', params: orgParams, scope: 'user' }))
    expect(problems(t)).toEqual(['projects.list [scope]'])
  })

  test('a path under /v1/, and a public path outside /api/v1/', () => {
    expect(problems(table(route({ id: 'me.get', path: '/v1/me' })))).toContain('me.get [path]')
    expect(problems(table(route({ id: 'me.get', path: '/me' })))).toEqual(['me.get [path]'])
    // A fixed public path must be scope none.
    expect(problems(table(route({ id: 'health.live', path: '/healthz', auth: 'public', scope: 'user' })))).toEqual(['health.live [scope]'])
  })

  test('a runner route with a :workspaceId or :orgId parameter, or outside /internal/v1/runner/', () => {
    const ws = table(route({ id: 'runner.events', method: 'POST', path: '/internal/v1/runner/workspaces/:workspaceId/events', params: z.strictObject({ workspaceId: Id }), auth: 'runner', scope: 'none' }))
    const found = routeRuleProblems(ws)
    expect(found.map((p) => `${p.routeId} [${p.rule}]`)).toEqual(['runner.events [runner]'])
    expect(found[0]?.message).toContain('runner credential')
    const org = table(route({ id: 'runner.events', method: 'POST', path: '/internal/v1/runner/orgs/:orgId/events', params: orgParams, auth: 'runner', scope: 'none' }))
    expect(problems(org)).toEqual(['runner.events [runner]'])
    expect(problems(table(route({ id: 'runner.events', method: 'POST', path: '/api/v1/runner/events', auth: 'runner', scope: 'none' })))).toEqual(['runner.events [runner]'])
  })

  test('an operator route outside /internal/v1/ops/', () => {
    expect(problems(table(route({ id: 'ops.drain', method: 'POST', path: '/internal/v1/drain', auth: 'operator', scope: 'none' })))).toEqual(['ops.drain [operator]'])
  })

  test('another /internal/ path needs an exemption with a reason', () => {
    expect(problems(table(route({ id: 'auth.jwks', path: '/internal/v1/keys', auth: 'public', scope: 'none' })))).toEqual(['auth.jwks [internal]'])
    expect(problems(table(route({ id: 'auth.jwks', path: '/internal/v1/jwks.json', auth: 'public', scope: 'none' })))).toEqual([])
    // /metrics is on the internal listener and not under /internal/; listing it lifts the /api/v1/ rule.
    expect(problems(table(route({ id: 'metrics.scrape', path: '/metrics', auth: 'public', scope: 'none' })))).toEqual([])
    expect(routeRuleProblems(table(route({ id: 'metrics.scrape', path: '/metrics', auth: 'public', scope: 'none' }))).map((p) => p.rule)).toEqual(['path'])
  })

  test('a POST answering 201 or 202 without an idempotency value', () => {
    for (const status of [201, 202] as const) {
      const found = routeRuleProblems(table(route({ id: 'orgs.create', method: 'POST', path: '/api/v1/orgs', status })))
      expect(found.map((p) => `${p.routeId} [${p.rule}]`)).toEqual(['orgs.create [idempotency]'])
      expect(found[0]?.message).toContain(String(status))
    }
    // A POST answering 200 or 204 (an action, not a create) needs none.
    expect(problems(table(route({ id: 'orgs.leave', method: 'POST', path: '/api/v1/orgs/leave' })))).toEqual([])
  })

  test('idempotency values that make no sense', () => {
    const bad = [
      route({ id: 'things.list', path: '/api/v1/me/things', idempotency: 'supported' }),
      route({ id: 'files.upload', method: 'POST', path: '/api/v1/me/files', status: 201, idempotency: 'supported', response: { kind: 'stream', contentTypes: ['application/zip'] } }),
      route({ id: 'tokens.create', method: 'POST', path: '/api/v1/me/tokens', status: 201, idempotency: { refuse: ' ' } }),
      route({ id: 'tokens.rotate', method: 'POST', path: '/api/v1/me/tokens/rotate', status: 201, idempotency: 'refuse' as never }),
    ]
    expect(problems(table(route({ id: 'things.change', method: 'PUT', path: '/api/v1/me/things', idempotency: 'supported', repeatable: true }), route({ id: 'things.list', path: '/api/v1/me/things', repeatable: true })))).toEqual(['things.change [idempotency]', 'things.list [idempotency]'])
    expect(problems(table(route({ id: 'things.change', method: 'PUT', path: '/api/v1/me/things', repeatable: true })))).toEqual([])
    expect(problems(table(...bad))).toEqual(['things.list [idempotency]', 'files.upload [idempotency]', 'tokens.create [idempotency]', 'tokens.rotate [idempotency]'])
    // PATCH, PUT and a DELETE that answers something may support it.
    for (const method of ['PATCH', 'PUT', 'DELETE'] as const) expect(problems(table(route({ id: 'things.update', method, path: '/api/v1/me/things', idempotency: 'supported' })))).toEqual([])
    expect(problems(table(route({ id: 'things.delete', method: 'DELETE', path: '/api/v1/me/things', status: 204, idempotency: 'supported', response: z.undefined() })))).toEqual(['things.delete [idempotency]'])
    // PLT-06: a webhook route may leave the header to its handler; no other route may, and it needs a reason
    expect(problems(table(route({ id: 'webhooks.thing', method: 'POST', path: '/api/v1/webhooks/thing', auth: 'webhook', scope: 'none', status: 202, idempotency: { byHandler: 'deduplicated by the delivery id' } })))).toEqual([])
    expect(problems(table(route({ id: 'things.create', method: 'POST', path: '/api/v1/me/things', status: 201, idempotency: { byHandler: 'x y' } })))).toEqual(['things.create [idempotency]'])
    expect(problems(table(route({ id: 'webhooks.other', method: 'POST', path: '/api/v1/webhooks/other', auth: 'webhook', scope: 'none', status: 202, idempotency: { byHandler: ' ' } })))).toEqual(['webhooks.other [idempotency]'])
  })

  test('each change in Studio can be asked for again when no answer comes, or says why not', () => {
    const twice: Readonly<Record<string, string>> = {
      'studio.runtimes.create': 'each has a code of its own, which is shown once',
      'studio.runtimes.newCode': 'each is another code, which is shown once',
      'studio.assistant.addDocument': 'the same file twice is two files',
      'studio.tryFiles.add': 'the same file twice is two files',
      'studio.rulePapers.addFile': 'the same file twice is two files',
      'studio.documents.read': 'a whole file is sent, and nothing of it is kept',
      'studio.contentRules.tryFile': 'a whole file is sent, and nothing of it is kept',
      'studio.pipeline.check': 'programs send it as a form, without this client',
      'studio.findings.tryChat': 'each sends a message',
      'studio.hosted.tryTold': 'each sends a message',
      'studio.contentRules.tryInRuntime': 'each asks a model',
      'studio.contentRules.measure': 'each asks a model',
      'studio.contentRules.compare': 'each asks a service that costs something',
    }
    const open = Object.entries<AnyRouteDef>(ROUTES).filter(([id, { method, idempotency, repeatable }]) => id.startsWith('studio.') && method !== 'GET' && idempotency !== 'supported' && !repeatable)
    expect(open.map(([id]) => id).sort()).toEqual(Object.keys(twice).sort())
  })

  test('a change of Cowork or the settings that names the version it was made on is not refused as somebody else\'s when its own answer got lost, or says why it is', () => {
    const ONCE = 'the answer holds a secret that is shown once'
    const ROWS = 'the answer holds numbers out of a database of the customer, which are kept only with the page'
    // the pages of these say that it may have been the person's own press (`isMaybeOwn`, apps/web/src/shell/__tests__/maybe-own.test.ts)
    const refused: Readonly<Record<string, string>> = {
      'tasks.address.update': ONCE, 'messageRules.update': ONCE, 'messageRules.newSecret': ONCE,
      'data.updatePage': ROWS, 'data.updateSchedule': ROWS, 'data.useNumber': ROWS,
      'publications.page': 'changes nothing', 'publications.linkPage': 'changes nothing',
    }
    /** What a change says that it was made on. */
    const NAMES = /^(?:expected(?:Version|Hosts)?|version|revision|replaces|was)$/
    const isVersioned = ({ body }: AnyRouteDef) => {
      const schema = z.toJSONSchema(body as z.ZodType, { unrepresentable: 'any', io: 'input' }) as { properties?: object; anyOf?: { properties?: object }[]; oneOf?: { properties?: object }[] }
      return [schema, ...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].some(({ properties = {} }) => Object.keys(properties).some((name) => NAMES.test(name)))
    }
    // Specs, the company map and what programs send have ways of their own
    const others = /^(?:specs|studio|companyMap|companySources|companyMapWatched|runner|relay)\./
    const open = Object.values<AnyRouteDef>(ROUTES).filter((route) => route.method !== 'GET' && route.method !== 'DELETE' && route.body && !others.test(route.id) && route.idempotency !== 'supported' && !route.repeatable && isVersioned(route))
    expect(open.map(({ id }) => id).sort()).toEqual(Object.keys(refused).sort())
  })

  test('a deletion of Cowork or the settings that answers something gives its answer again when it got lost, or says why it need not', () => {
    const SAME = 'asked again it answers the same: nothing is not found'
    const again: Readonly<Record<string, string>> = {
      'orgs.delete': 'whoever deletes an organisation is taken out of it, so there is nobody to answer',
      'me.delete': 'the person is signed out everywhere then',
      'audit.look.unsee': SAME, 'wiki.delete': SAME, 'me.notificationPreferences.reset': SAME, 'publicCode.removeService': SAME,
      'me.sourceSignIns.end': SAME, 'personSources.endOne': SAME, 'personSources.endAll': SAME,
      'data.deleteSchedule': 'the answer holds numbers out of a database of the customer: the page reads again by itself when nothing is there any more',
    }
    const others = /^(?:specs|studio|companyMap\w*|companySources|runner|relay)\./
    const open = Object.values<AnyRouteDef>(ROUTES).filter((route) => route.method === 'DELETE' && route.status !== 204 && !others.test(route.id) && route.idempotency !== 'supported' && !route.repeatable
      // the client gives `{}` by itself
      && !('kind' in route.response) && !(route.response as z.ZodType).safeParse({}).success)
    expect(open.map(({ id }) => id).sort()).toEqual(Object.keys(again).sort())
  })

  test('no answer that is kept for a second press holds a secret', () => {
    /** The texts of an answer whose name says that they are one. */
    const secretsIn = (one: unknown): string[] => {
      if (typeof one !== 'object' || one === null) return []
      const { properties = {} } = one as { properties?: Record<string, { type?: string | string[]; anyOf?: { type?: string }[] }> }
      const isText = ({ type, anyOf = [] }: { type?: string | string[]; anyOf?: { type?: string }[] }) => [type, ...anyOf.map((way) => way.type)].flat().includes('string')
      return [...Object.entries(properties).filter(([name, value]) => /secret$|password$|^apiKey$|^privateKey$/i.test(name) && isText(value)).map(([name]) => name), ...Object.values(one).flatMap(secretsIn)]
    }
    const answerOf = (response: z.ZodType) => secretsIn(z.toJSONSchema(response, { unrepresentable: 'any', io: 'output' }))
    expect(answerOf(z.strictObject({ made: z.array(z.strictObject({ secret: z.string().nullable(), hasSecret: z.boolean() })) }))).toEqual(['secret'])
    const kept = Object.values<AnyRouteDef>(ROUTES).filter(({ idempotency, response }) => idempotency === 'supported' && !('kind' in response))
    expect(kept.length).toBeGreaterThan(400)
    expect(kept.flatMap(({ id, response }) => answerOf(response as z.ZodType).map((name) => `${id}: ${name}`))).toEqual([])
  })

  test('a route of Studio without a right for programs, without a reason why only people reach it, or with both', () => {
    const studio = (over: Partial<AnyRouteDef>) => problems(table(route({ id: 'studio.things.get', path: '/api/v1/orgs/:orgId/studio/things', params: orgParams, scope: 'org', ...over })))
    expect(studio({ ...studioRead })).toEqual([])
    expect(studio({ ...studioPeople('members') })).toEqual([])
    // as somebody would write a new one who does not know of it
    expect(studio({ auth: 'session' })).toEqual(['studio.things.get [studio]'])
    expect(studio({ auth: 'session', peopleOnly: 'because' })).toEqual(['studio.things.get [studio]'])
    expect(studio({ auth: 'public' })).toEqual(['studio.things.get [studio]'])
    expect(studio({ auth: 'session_or_token' })).toEqual(['studio.things.get [studio]'])
    expect(studio({ auth: 'session_or_token', scopes: [] })).toEqual(['studio.things.get [studio]'])
    expect(studio({ auth: 'session_or_token', scopes: ['org:read'] })).toEqual(['studio.things.get [studio]'])
    expect(studio({ auth: 'session_or_token', scopes: ['studio:read', 'studio:write'] })).toEqual(['studio.things.get [studio]'])
    expect(studio({ ...studioRead, peopleOnly: 'members' })).toEqual(['studio.things.get [studio]'])
    expect(studio({ ...studioPeople('members'), scopes: ['studio:read'] })).toEqual(['studio.things.get [studio]'])
    // the reason belongs to Studio
    expect(problems(table(route({ id: 'things.get', path: '/api/v1/me/things', auth: 'session', peopleOnly: 'members' })))).toEqual(['things.get [studio]'])
  })

  test('a path parameter without a schema', () => {
    expect(problems(table(route({ id: 'things.get', path: '/api/v1/orgs/:orgId/things/:thingId', params: orgParams, scope: 'org' })))).toEqual(['things.get [params]'])
    expect(problems(table(route({ id: 'things.get', path: '/api/v1/orgs/:orgId/things', scope: 'org' })))).toEqual(['things.get [params]'])
  })

  test('ids look like <area>.<verb> and the table key is the id', () => {
    expect(problems(table(route({ id: 'health' })))).toEqual(['health [id]'])
    expect(problems(table(route({ id: 'Health.ready' })))).toEqual(['Health.ready [id]'])
    expect(problems({ 'health.other': route({ id: 'health.ready' }) })).toEqual(['health.ready [id]'])
    expect(problems(table(route({ id: 'orgs.members.list' })))).toEqual([])
  })

  test('a route that is not org and takes an orgId field, unless exempted', () => {
    const body = z.strictObject({ orgId: Id })
    const t = table(route({ id: 'me.defaultOrg.set', method: 'PUT', path: '/api/v1/me/default-org', body }))
    expect(problems(t)).toEqual(['me.defaultOrg.set [org_id_field]'])
    expect(routeRuleProblems(t, { orgIdField: { 'me.defaultOrg.set': 'chooses an organisation of the signed-in person' } })).toEqual([])
    expect(routeRuleProblems(t, { orgIdField: { 'me.defaultOrg.set': '  ' } }).map((p) => p.rule)).toEqual(['org_id_field'])
    // Found through optional, pipe and union wrappers, and in the query.
    const wrapped = table(route({ id: 'me.search', path: '/api/v1/me/search', query: z.union([z.strictObject({ q: z.string().max(9) }), z.strictObject({ orgId: Id })]).optional() }))
    expect(problems(wrapped)).toEqual(['me.search [org_id_field]'])
  })

  test('scope must be one of the three values', () => {
    expect(structuralRouteProblems(route({ id: 'me.get', scope: 'team' as never })).map((p) => p.rule)).toEqual(['scope'])
    expect(structuralRouteProblems(route({ id: 'me.get', scope: undefined as never })).map((p) => p.rule)).toEqual(['scope'])
  })

  test('objectKeys reads object schemas through wrappers and returns null otherwise', () => {
    expect(objectKeys(z.strictObject({ a: z.string() }).optional().nullable())).toEqual(['a'])
    expect(objectKeys(z.strictObject({ a: z.string() }).default({ a: 'x' }))).toEqual(['a'])
    expect(objectKeys(z.strictObject({ a: z.string() }).transform((v) => v))).toEqual(['a'])
    expect(objectKeys(z.string())).toBeNull()
    expect(objectKeys(undefined)).toBeNull()
  })

  test('formatRouteProblems gives one line per problem', () => {
    const t = table(route({ id: 'projects.list', path: '/api/v1/projects', scope: 'org' }), route({ id: 'orgs.create', method: 'POST', path: '/api/v1/orgs', status: 201 }))
    const text = formatRouteProblems(routeRuleProblems(t))
    expect(text.split('\n')).toHaveLength(2)
    expect(text).toContain('projects.list [scope]')
    expect(text).toContain('orgs.create [idempotency]')
  })
})
