import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { answersWithExample, isDescribed } from '../http/openapi.ts'
import { OPENAPI_FILE, openApiText } from '../../scripts/openapi.ts'
import { route, routeProblems, RouteTable, type Route } from '../http/routes.ts'
import { ROUTES } from '../routes/index.ts'
import { described } from './callers.ts'

const line = (more: Partial<Route> = {}): Route => ({ ...route({ id: 'things.list', method: 'GET', path: '/api/v1/areas/:area/things', who: { kind: 'roles', roles: ['operator'] }, summary: 'Things', answer: z.object({}), handle: async () => ({}) }), ...more })

describe('the table of routes', () => {
  test('the one of the program has no problem', () => {
    expect(routeProblems(ROUTES)).toEqual([])
  })

  const wrong: Array<[string, Route[], string]> = [
    ['a route that does not say who', [line({ who: undefined as never })], 'does not say who may call it'],
    ['no role', [line({ who: { kind: 'roles', roles: [] } })], 'names no role, or one that does not exist'],
    ['a role that does not exist', [line({ who: { kind: 'roles', roles: ['boss' as never] } })], 'names no role, or one that does not exist'],
    ['any role without an area', [line({ path: '/api/v1/things', who: { kind: 'any_role' } })], 'is for the roles of an area, but has no area in its path'],
    ['roles without an area', [line({ path: '/api/v1/things' })], 'has roles, but no area in its path'],
    ['an area without roles', [line({ who: { kind: 'signed_in' } })], 'has an area in its path, but does not name the roles'],
    ['an area for anyone', [line({ who: { kind: 'anyone', why: 'x' } })], 'has an area in its path, but does not name the roles'],
    ['an area in another place', [line({ path: '/api/v1/things/:area', who: { kind: 'signed_in' } })], 'names its area in another place than /api/v1/areas/:area'],
    ['open without a reason', [line({ path: '/open', who: { kind: 'anyone', why: ' ' } })], 'is open to anyone without a reason'],
    ['the same id twice', [line(), line({ path: '/api/v1/areas/:area/more' })], 'there are two with this id'],
    ['the same path twice', [line(), line({ id: 'things.other', path: '/api/v1/areas/:area/things' })], 'has the path of things.list'],
    ['any text without a place for it', [line({ anyText: 'The route deals with it' })], 'takes any text without a place for it or without a word about it'],
    ['any text without a reason', [line({ method: 'POST', body: z.object({}), anyText: ' ' })], 'takes any text without a place for it or without a word about it'],
    ['a body in two ways', [line({ method: 'POST', body: z.object({}), pieces: { type: 'application/octet-stream', max: 1 } })], 'takes its body in two ways'],
    ['a path that is none', [line({ path: '/api/v1/areas/:area/Things/' })], 'its path /api/v1/areas/:area/Things/ is not like'],
  ]
  test.each(wrong)('finds %s', (_, routes, says) => {
    expect(routeProblems(routes).join('\n')).toContain(says)
    expect(() => new RouteTable(routes)).toThrow('The table of routes is wrong')
  })

  test('finds the route of a path: the exact one before one with a parameter, and nothing for a longer or a shorter path', () => {
    const table = new RouteTable([line({ id: 'one', path: '/api/v1/areas/:area/things/:thing' }), line({ id: 'newest', path: '/api/v1/areas/:area/things/newest' }), line({ id: 'change', method: 'PUT', path: '/api/v1/areas/:area/things/:thing' })])
    const find = (method: string, path: string) => {
      const found = table.find(method, path)
      return found && 'route' in found ? [found.route.id, found.params] : found
    }
    expect(find('GET', '/api/v1/areas/a/things/newest')).toEqual(['newest', { area: 'a' }])
    expect(find('GET', '/api/v1/areas/a/things/7')).toEqual(['one', { area: 'a', thing: '7' }])
    expect(find('PUT', '/api/v1/areas/a/things/newest')).toEqual(['change', { area: 'a', thing: 'newest' }])
    expect(find('POST', '/api/v1/areas/a/things/7')).toEqual({ allow: ['GET', 'PUT'] })
    for (const path of ['/', '', '/api/v1/areas/a/things', '/api/v1/areas/a/things/', '/api/v1/areas/a/things/7/', '/api/v1/areas/a/things/7/x', '/api/v1/areas//things/7']) expect(find('GET', path)).toBeNull()
  })
})

describe('the description of the API', () => {
  test('docs/agents/runtime-openapi.json is the one of this table: run "bun run openapi" in apps/agent-runtime after a change', () => {
    expect(readFileSync(OPENAPI_FILE, 'utf8') === openApiText()).toBe(true)
  })

  test('names every route with its roles, its parameters and its errors', () => {
    const api = JSON.parse(openApiText()) as { paths: Record<string, Record<string, any>>; components: { schemas: Record<string, unknown> } }
    const operations = Object.values(api.paths).flatMap((methods) => Object.values(methods))
    expect(operations.map((o) => o.operationId).sort()).toEqual(ROUTES.map((r) => r.id).sort())
    const give = api.paths['/api/v1/areas/{area}/people/{person}/roles/{role}']!.put
    expect(give).toMatchObject({ 'x-roles': ['administrator'], security: [{ session: [] }] })
    expect(give.parameters.map((p: { name: string; in: string; required: boolean }) => [p.name, p.in, p.required])).toEqual([['area', 'path', true], ['person', 'path', true], ['role', 'path', true]])
    expect(Object.keys(give.responses)).toEqual(['204', '400', '401', '403', '404', '500', '503'])
    const create = api.paths['/api/v1/areas/{area}/access-keys']!.post
    expect(create.requestBody.content['application/json'].schema).toMatchObject({ required: ['name', 'role', 'endsAt'], additionalProperties: false })
    expect(create.requestBody.content['application/json'].schema.properties.role.enum).toEqual(['builder', 'operator', 'auditor', 'administrator', 'worker', 'agent', 'caller', 'costs', 'memory', 'guard', 'program'])
    // the open door is for the key of an agent of another kit alone: no role and no session opens it
    const door = api.paths['/api/v1/door/mcp']!.post
    expect(door).toMatchObject({ description: 'Only for the access key of an agent of another kit, of the role agent.', security: [{ accessKey: [] }] })
    expect(door['x-roles']).toBeUndefined()
    // with what the server of the protocol answers itself: a notification (202) and its own refusals (400, 406, 413, 415)
    expect(Object.keys(door.responses)).toEqual(['200', '202', '400', '401', '403', '406', '413', '415', '429', '500', '503'])
    // its errors are errors of JSON-RPC, as the clients of the protocol read them, and those of every other address are not
    expect(door.responses['429'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/RpcError' })
    expect(create.responses['401'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/Error' })
    expect(api.components.schemas.RpcError).toMatchObject({ required: ['jsonrpc', 'id', 'error'], properties: { error: { required: ['code', 'message', 'data'], properties: { data: { required: ['code', 'requestId'] } } } } })
    expect(ROUTES.filter(({ errorsAs }) => errorsAs !== undefined).map(({ id }) => id)).toEqual(['a2a.call', 'a2a_visitors.call', 'door.mcp', 'ready_tool.workflow', 'ready_tool.agent'])
  })

  test('the program knows of each route what its description says, so that an answer that is not in it stands in the log', () => {
    const api = JSON.parse(openApiText()) as { paths: Record<string, Record<string, { operationId: string; responses: Record<string, unknown> }>> }
    const responses = new Map(Object.values(api.paths).flatMap((methods) => Object.values(methods)).map((o) => [o.operationId, Object.keys(o.responses)]))
    for (const route of ROUTES) {
      const known = Array.from({ length: 500 }, (_, i) => 100 + i).filter((status) => isDescribed(route, status))
      expect([route.id, known.map(String)]).toEqual([route.id, responses.get(route.id)!.toSorted()])
    }
  })

  test('an example is one that the route would take and give, and every route of a conversation has one', () => {
    // a schema of an answer takes the times as the program has them
    const asGiven = (value: unknown): unknown => JSON.parse(JSON.stringify(value), (_, one: unknown) => (typeof one === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(one) ? new Date(one) : one))
    // what is kept as JSON, such as a sheet, has its times as texts
    const issuesOf = (schema: z.ZodType, value: unknown): z.core.$ZodIssue[] => {
      const given = asGiven(value)
      const issues = schema.safeParse(given).error?.issues ?? []
      const texts = issues.filter((one) => one.code === 'invalid_type' && one.expected === 'string' && one.path.reduce<unknown>((part, step) => (part as Record<PropertyKey, unknown>)[step], given) instanceof Date)
      for (const { path } of texts) {
        const within = path.slice(0, -1).reduce<unknown>((part, step) => (part as Record<PropertyKey, unknown>)[step], given) as Record<PropertyKey, unknown>
        within[path.at(-1)!] = (within[path.at(-1)!] as Date).toISOString()
      }
      return texts.length === 0 ? issues : (schema.safeParse(given).error?.issues ?? [])
    }
    const shown = ROUTES.filter(({ example }) => example !== undefined)
    for (const { id, body, answer, example } of shown) {
      if (example!.body !== undefined) expect([id, body!.safeParse(example!.body).error?.issues]).toEqual([id, undefined])
      const schemas = answer === null ? [] : answer instanceof z.ZodType ? [answer] : answersWithExample(answer.json ?? {}).map(([, schema]) => schema)
      if (example!.answer !== undefined) expect([id, schemas.length > 0, schemas.flatMap((schema) => issuesOf(schema, example!.answer))]).toEqual([id, true, []])
    }
    // a file alone has no example: there is no JSON in the answer
    const talks = ROUTES.filter(({ id, method, answer, body }) => id.startsWith('conversations.') && (body !== undefined || (method === 'GET' && answer !== null && (answer instanceof z.ZodType || answer.json !== undefined))))
    expect(talks.filter(({ example }) => example === undefined).map(({ id }) => id)).toEqual([])
  })
  test('names each status that a route gives, also of one that only sends the browser on (#1564)', () => {
    const { paths } = JSON.parse(openApiText()) as { paths: Record<string, Record<string, { responses: object }>> }
    const statuses = (method: string, path: string) => Object.keys(paths[path]![method]!.responses)
    expect(statuses('get', '/sign-in')).toEqual(['302', '400', '403', '500', '503'])
    expect(statuses('get', '/connect')).toEqual(['200', '302', '400', '404', '500', '503'])
    // the event is written down, and its work begins later. 200 for a system that counts everything else as a failure
    expect(statuses('post', '/api/v1/events/{address}').filter((status) => status.startsWith('2'))).toEqual(['200', '202'])
    expect(statuses('get', '/api/v1/areas/{area}/approvals/{approval}/now')).toContain('409')
  })

  test('the helper through which the tests call the program knows an answer that is not described', () => {
    expect(() => described('GET', '/api/v1/areas/finance/approvals/a-1/now?x=1', 409)).not.toThrow()
    expect(() => described('GET', '/api/v1/areas/finance/approvals/a-1', 409)).toThrow('approvals.get answers 409, and its description does not say so.')
    // an address that is none, and a method that an address does not take, have no description
    expect(() => described('GET', '/api/v1/nothing', 404)).not.toThrow()
    expect(() => described('DELETE', '/api/v1/me', 405)).not.toThrow()
  })
})
