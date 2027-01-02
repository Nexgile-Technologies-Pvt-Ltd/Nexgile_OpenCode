/** The OpenAPI document (PLT-14 step 13): generation, the routes it lists, the snapshot. */
import { describe, expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { API_FILE_VERSIONS } from '@nexgile/agent-spec/api-file'
import { openApiProblem } from '@nexgile/agent-spec/openapi'
import { OPENAPI_VERSIONS, ROUTES, SETTINGS_KIND_NAMES, settingsScopes } from '@nexgile/platform-client'
import { settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { OPENAPI_SNAPSHOT, openApiSnapshotText } from '../../../scripts/openapi.ts'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { STUDIO_ROUTE_WORDS } from '../../studio/programs/words.ts'
import { groupOfRoute, openApiDocument } from '../openapi.ts'
import { ROUTE_WORDS } from '../route-words.ts'

const ops = (doc: ReturnType<typeof openApiDocument>) =>
  Object.entries(doc.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => ({ path, method, op: op as Record<string, any> })))

const routeOf = (operationId: string): string => (operationId.startsWith('settingsApi.') ? operationId.split('.').slice(0, 2).join('.') : operationId)
const isSetting = (operationId: string): boolean => routeOf(operationId) !== operationId

describe('OpenAPI document', () => {
  test('openapi 3.1.0; every session_or_token route once, and no session, runner, webhook, operator or public route', () => {
    const doc = openApiDocument()
    expect(doc.openapi).toBe('3.1.0')
    // a kind of setting has operations of its own (CLI-10), which the next test looks at
    const listed = [...new Set(ops(doc).map((o) => routeOf(o.op.operationId)))].sort()
    expect(new Set(ops(doc).map((o) => o.op.operationId)).size).toBe(ops(doc).length)
    const tokenRoutes = (Object.values(ROUTES) as Array<{ id: string; auth: string }>).filter((r) => r.auth === 'session_or_token').map((r) => r.id).sort()
    expect(listed).toEqual(tokenRoutes)
    for (const r of Object.values(ROUTES) as Array<{ id: string; auth: string }>) if (r.auth !== 'session_or_token') expect(listed).not.toContain(r.id)
    expect(listed).toContain('orgs.get')
    expect(listed).not.toContain('me.apiTokens.create')
    expect(listed).not.toContain('runner.register')
  })

  test('each operation: bearer security with its scopes in x-required-scopes, path parameters, the Error component for 4xx and 5xx', () => {
    const doc = openApiDocument()
    expect(doc.components).toMatchObject({ securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } }, schemas: { Error: { type: 'object' } } })
    for (const { path, op } of ops(doc)) {
      const route = (ROUTES as unknown as Record<string, { scopes?: readonly string[]; path: string }>)[routeOf(op.operationId)]!
      if (!isSetting(op.operationId)) expect(op['x-required-scopes']).toEqual(route.scopes)
      expect(op.security).toEqual([{ bearerAuth: op['x-required-scopes'] }])
      for (const name of [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])) expect(op.parameters).toContainEqual(expect.objectContaining({ name, in: 'path', required: true }))
      expect(op.responses['4XX'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/Error' })
    }
    const invite = ops(doc).find((o) => o.op.operationId === 'orgs.invitations.create')!.op
    expect(invite.requestBody.content['application/json'].schema.properties.email).toBeDefined()
    expect([invite['x-idempotency'], invite['x-repeatable']]).toEqual(['refused', undefined])
    const rename = ops(doc).find((o) => o.op.operationId === 'studio.branches.rename')!.op
    expect([rename['x-idempotency'], rename['x-repeatable']]).toEqual([undefined, true])
    // a body that a request may leave out is not said to be needed
    expect(invite.requestBody.required).toBe(true)
    for (const { op } of ops(doc)) if (op.requestBody && !isSetting(op.operationId)) expect([op.operationId, op.requestBody.required]).toEqual([op.operationId, !(ROUTES as any)[op.operationId].body.safeParse(undefined).success])
    const remove = ops(doc).find((o) => o.op.operationId === 'orgs.members.remove')!.op
    expect(remove.responses['204']).toEqual({ description: 'No content.' })
    const csv = ops(doc).find((o) => o.op.operationId === 'usage.export')!.op
    expect(Object.keys(csv.responses['200'].content)).toEqual(['text/csv'])
    const daily = ops(doc).find((o) => o.op.operationId === 'usage.daily')!.op
    expect(daily.parameters.map((p: { name: string }) => p.name).sort()).toEqual(['from', 'groupBy', 'meter', 'orgId', 'to'])
  })

  test('each kind of setting has its own paths: what it can do, its fields, what is never read back, and its scopes', () => {
    const doc = openApiDocument()
    const schemas = doc.components.schemas as Record<string, any>
    for (const kind of SETTINGS_KIND_NAMES) {
      const info = settingsKind(kind)
      const { read, write } = settingsScopes(info.area)
      const [several, one] = [doc.paths[`/api/v1/orgs/{orgId}/config/${kind}`]!, doc.paths[`/api/v1/orgs/{orgId}/config/${kind}/{id}`]!] as Record<string, any>[]
      expect([kind, Object.keys(several!), Object.keys(one!)]).toEqual([kind, ['get', ...(info.may.includes('create') ? ['post'] : [])], ['get', ...(info.may.includes('change') ? ['patch'] : []), ...(info.may.includes('delete') ? ['delete'] : [])]])
      const fields = schemas[`Setting.${kind}`].properties.value.properties
      for (const field of info.writeOnly ?? []) expect([kind, field, Object.hasOwn(fields, field)]).toEqual([kind, field, false])
      // what can only be read says everything in `about`
      expect([kind, Object.keys(fields).length > 0]).toEqual([kind, info.may.length > 0])
      for (const op of [several!.get, one!.get]) expect(op['x-required-scopes']).toEqual([read, write])
      const writes = [several!.post, one!.patch, one!.delete].filter(Boolean)
      for (const op of writes) expect([kind, op['x-required-scopes']]).toEqual([kind, [write, ...(info.isProtected ? ['settings_protected:write'] : [])]])
      for (const op of [one!.patch, one!.delete].filter(Boolean)) expect(op.parameters).toContainEqual(expect.objectContaining({ name: 'If-Match', in: 'header', required: true }))
      for (const op of [several!.post, one!.patch].filter(Boolean)) {
        const { value } = op.requestBody.content['application/json'].schema.properties
        for (const [field, schema] of Object.entries<any>(value.properties)) expect([kind, field, schema.writeOnly === true]).toEqual([kind, field, info.writeOnly?.includes(field) === true])
      }
    }
    expect(Object.keys(doc.paths).filter((path) => path.includes('/config/') && path.includes('{kind}'))).toEqual(['/api/v1/orgs/{orgId}/config/managed/{kind}/{id}'])
  })

  test('test/__snapshots__/openapi.json is current (regenerate: cd apps/platform-api && bun scripts/openapi.ts)', () => {
    expect(readFileSync(OPENAPI_SNAPSHOT, 'utf8')).toBe(openApiSnapshotText())
  })

  test('each operation says in a sentence what it does, and no sentence is left of a route that is gone', () => {
    const all = ops(openApiDocument())
    expect(all.filter(({ op }) => !/^[^\n]{5,300}$/.test(op.summary ?? '')).map(({ op }) => op.operationId)).toEqual([])
    const known = new Set(all.map(({ op }) => op.operationId))
    expect(Object.keys(ROUTE_WORDS).filter((id) => !known.has(id) || STUDIO_ROUTE_WORDS[id] !== undefined)).toEqual([])
  })

  test('GET /api/v1/openapi.json: public, Cache-Control public max-age=300, the same document with the address of this platform', async () => {
    const t = buildTestApp({})
    const res = await t.request('/api/v1/openapi.json')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=300')
    expect(await res.json()).toEqual({ ...JSON.parse(openApiSnapshotText()), servers: [{ url: t.config.publicOrigin }] })
  })

  describe('for a program that somebody makes from it (docs/agents/programs-from-the-api.md)', () => {
    const t = buildTestApp({})
    type File = Record<string, any>
    const read = async (query = ''): Promise<File> => (await (await t.request(`/api/v1/openapi.json?${query}`)).json()) as File
    const idsOf = (file: File): string[] => Object.values<Record<string, any>>(file.paths).flatMap((methods) => Object.values(methods).map(({ operationId }) => operationId as string)).sort()

    test('the versions are those of the module, and each is one that the standard knows, whole and with the routes of Studio', async () => {
      expect([...OPENAPI_VERSIONS]).toEqual([...API_FILE_VERSIONS])
      for (const query of ['', 'version=3.0', 'words=open', 'version=3.0&words=open', 'area=studio', 'area=studio&version=3.0']) expect({ query, problem: openApiProblem(JSON.stringify(await read(query))) }).toEqual({ query, problem: null })
      const old = await read('version=2.0')
      expect([old.swagger, old.openapi, old.components, old.securityDefinitions]).toEqual(['2.0', undefined, undefined, { bearerAuth: expect.objectContaining({ type: 'apiKey', in: 'header', name: 'Authorization' }) }])
      expect(idsOf(old)).toEqual(idsOf(await read()))
      expect((await read('area=studio')).info.title).toBe('Nexgile Studio API')
    }, 60_000)

    test('each route is in one group, and a group has at most a hundred of them', async () => {
      const file = await read()
      const groups: Record<string, number> = {}
      for (const methods of Object.values<Record<string, any>>(file.paths)) for (const { operationId, tags } of Object.values(methods)) {
        expect(tags).toEqual([groupOfRoute(operationId)])
        groups[tags[0]] = (groups[tags[0]] ?? 0) + 1
      }
      expect(Object.entries(groups).filter(([, count]) => count > 100)).toEqual([])
      expect(file.tags.map(({ name }: { name: string }) => name)).toEqual(Object.keys(groups).sort())
      expect(['orgs.get', 'studio.pipeline.send', 'settingsApi.kinds', 'settingsApi.list.language', 'specs.testRuns.get', 'tasks.check.remove'].map(groupOfRoute)).toEqual(['orgs', 'studio.pipeline', 'settingsApi', expect.stringMatching(/^settings\.[a-z_]+$/), 'specs.testRuns', 'tasks'])
    })

    test('some groups are a small file, which an old gateway takes, and the first part of a name is all that begin with it', async () => {
      const some = await read('groups=studio.pipeline, threads&version=2.0')
      expect([...new Set(idsOf(some).map(groupOfRoute))].sort()).toEqual(['studio.pipeline', 'threads'])
      expect(JSON.stringify(some).length).toBeLessThan(1_000_000)
      expect(idsOf(await read('groups=studio'))).toEqual(idsOf(await read('area=studio')))
      expect(idsOf(await read('area=studio&groups=studio.pipeline')).every((id) => id.startsWith('studio.pipeline.'))).toBe(true)
    })

    test('says which groups there are when one is not there', async () => {
      const answer = async (query: string) => {
        const res = await t.request(`/api/v1/openapi.json?${query}`)
        const { error } = (await res.json()) as { error: { code: string; message: string; details?: unknown } }
        return { status: res.status, code: error.code, details: error.details, message: error.message }
      }
      expect(await answer('groups=threads,thread')).toEqual({ status: 400, code: 'validation_failed', details: { reason: 'no_such_group' }, message: expect.stringMatching(/^There is no group "thread"\. These are there: activity, /) })
      expect((await answer('area=studio&groups=threads')).message).toStartWith('There is no group "threads". These are there: studio.')
      for (const query of ['version=3', 'version=3.2', 'words=all', 'groups=', `groups=${'a'.repeat(2_001)}`]) expect([query, (await t.request(`/api/v1/openapi.json?${query}`)).status]).toEqual([query, 400])
    })

    test('with open words a program goes on when a later version answers with a new one', async () => {
      const state = async (query: string) => (await read(`groups=threads&${query}`)).paths['/api/v1/orgs/{orgId}/threads/{threadId}'].get.responses[200].content['application/json'].schema.properties.state
      expect((await state('')).enum.length).toBeGreaterThan(2)
      expect(await state('words=open')).toMatchObject({ type: 'string', 'x-extensible-enum': expect.any(Array), description: expect.stringMatching(/^Today one of "/) })
    })
  })

  test('is written out and packed once, however many ask: nobody without an account keeps the service busy with it', async () => {
    const t = buildTestApp({})
    const ask = (path: string, takes?: string) => t.request(path, takes === undefined ? {} : { headers: { 'accept-encoding': takes } })
    const [plain, packed, refuses, studio] = [await ask('/api/v1/openapi.json'), await ask('/api/v1/openapi.json', 'br, gzip'), await ask('/api/v1/openapi.json', 'gzip;q=0'), await ask('/api/v1/openapi.json?area=studio', 'gzip')]
    expect([plain, packed, refuses, studio].map((res) => [res.status, res.headers.get('content-encoding'), res.headers.get('vary')])).toEqual([[200, null, 'Accept-Encoding'], [200, 'gzip', 'Accept-Encoding'], [200, null, 'Accept-Encoding'], [200, 'gzip', 'Accept-Encoding']])
    const [text, bytes] = [await plain.text(), new Uint8Array(await packed.arrayBuffer())]
    expect(new TextDecoder().decode(Bun.gunzipSync(bytes))).toBe(text)
    expect(await refuses.text()).toBe(text)
    expect(bytes.byteLength).toBeLessThan(text.length / 10)
    expect(Object.keys(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await studio.arrayBuffer())))).paths).every((path) => path.startsWith('/api/v1/'))).toBe(true)
    const stringify = spyOn(JSON, 'stringify')
    const gzip = spyOn(Bun, 'gzipSync')
    try {
      for (const takes of ['gzip', '']) expect((await ask('/api/v1/openapi.json', takes)).status).toBe(200)
      expect([gzip.mock.calls.length, stringify.mock.results.filter(({ value }) => String(value).length > 1_000_000).length]).toEqual([0, 0])
    } finally {
      stringify.mockRestore()
      gzip.mockRestore()
    }
  })
})
