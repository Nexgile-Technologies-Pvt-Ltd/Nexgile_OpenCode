/** The OpenAPI document (PLT-14 step 13): generation, the routes it lists, the snapshot. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { ROUTES } from '@nexgile/platform-client'
import { OPENAPI_SNAPSHOT, openApiSnapshotText } from '../../../scripts/openapi.ts'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { openApiDocument } from '../openapi.ts'

const ops = (doc: ReturnType<typeof openApiDocument>) =>
  Object.entries(doc.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => ({ path, method, op: op as Record<string, any> })))

describe('OpenAPI document', () => {
  test('openapi 3.1.0; every session_or_token route once, and no session, runner, webhook, operator or public route', () => {
    const doc = openApiDocument()
    expect(doc.openapi).toBe('3.1.0')
    const listed = ops(doc).map((o) => o.op.operationId).sort()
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
      const route = (ROUTES as unknown as Record<string, { scopes?: readonly string[]; path: string }>)[op.operationId]!
      expect(op['x-required-scopes']).toEqual(route.scopes)
      expect(op.security).toEqual([{ bearerAuth: route.scopes }])
      for (const name of [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])) expect(op.parameters).toContainEqual(expect.objectContaining({ name, in: 'path', required: true }))
      expect(op.responses['4XX'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/Error' })
    }
    const invite = ops(doc).find((o) => o.op.operationId === 'orgs.invitations.create')!.op
    expect(invite.requestBody.content['application/json'].schema.properties.email).toBeDefined()
    expect(invite['x-idempotency']).toBe('refused')
    // a body that a request may leave out is not said to be needed
    expect(invite.requestBody.required).toBe(true)
    for (const { op } of ops(doc)) if (op.requestBody) expect([op.operationId, op.requestBody.required]).toEqual([op.operationId, !(ROUTES as any)[op.operationId].body.safeParse(undefined).success])
    const remove = ops(doc).find((o) => o.op.operationId === 'orgs.members.remove')!.op
    expect(remove.responses['204']).toEqual({ description: 'No content.' })
    const csv = ops(doc).find((o) => o.op.operationId === 'usage.export')!.op
    expect(Object.keys(csv.responses['200'].content)).toEqual(['text/csv'])
    const daily = ops(doc).find((o) => o.op.operationId === 'usage.daily')!.op
    expect(daily.parameters.map((p: { name: string }) => p.name).sort()).toEqual(['from', 'groupBy', 'meter', 'orgId', 'to'])
  })

  test('test/__snapshots__/openapi.json is current (regenerate: cd apps/platform-api && bun scripts/openapi.ts)', () => {
    expect(readFileSync(OPENAPI_SNAPSHOT, 'utf8')).toBe(openApiSnapshotText())
  })

  test('GET /api/v1/openapi.json: public, Cache-Control public max-age=300, the same document', async () => {
    const t = buildTestApp({})
    const res = await t.request('/api/v1/openapi.json')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=300')
    expect(await res.json()).toEqual(JSON.parse(openApiSnapshotText()))
  })
})
