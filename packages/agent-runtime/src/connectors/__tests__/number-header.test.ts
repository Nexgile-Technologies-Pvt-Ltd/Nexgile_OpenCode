/** `number_header` of a connection: the system hears the number by which our record knows a call, in a header that an administrator names, and without that nothing of it. */
import { afterAll, describe, expect, test } from 'bun:test'
import type { JsonObject, ToolCall } from '../../contracts/index.ts'
import { A2aSettingsSchema } from '../a2a/index.ts'
import { world as agentWorld } from '../a2a/__tests__/world.ts'
import { callOf as appCall, connectorTo, OddSystem, settingsAt, text as appText } from '../app/__tests__/system.ts'
import { appSettingsProblem } from '../app/index.ts'
import { callOf, connected, object, text } from '../http/__tests__/world.ts'
import { httpSettingsProblem } from '../http/index.ts'
import { ADD, GET, openWorld } from '../mcp/__tests__/world.ts'
import { mcpSettingsProblem } from '../mcp/index.ts'
import { problemIn } from '../settings.ts'

const FROM = { runId: 'run-7', requestKey: 'pay/1' }
const closing: Array<() => unknown> = []
afterAll(() => Promise.all(closing.map((close) => close())))

/** What goes out over this line, by its method and the last part of its address. */
function line() {
  const seen: Array<{ to: string; headers: Headers }> = []
  const over = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init)
    seen.push({ to: `${request.method} ${new URL(request.url).pathname.split('/').at(-1)}`, headers: new Headers(request.headers) })
    return fetch(input, init)
  }) as typeof fetch
  return { seen, over, said: (name: string) => seen.map(({ to, headers }) => `${to}: ${headers.get(name)}`) }
}

describe('a system over HTTP', () => {
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch: (request) => (new URL(request.url).pathname === '/records/moved' ? Response.redirect('/records/r-1', 302) : Response.json({ id: 'r-1' })),
  })
  closing.push(() => server.stop(true))
  const outputSchema = object({ id: text() }, ['id'])
  const ask = async (settings: JsonObject, call: Partial<ToolCall>, operation: JsonObject = { method: 'GET', path: '/records/{id}' }, id = 'r-1') => {
    const { seen, over, said } = line()
    const { connector } = connected({ url: server.url.origin, sign_in: 'bearer', ...settings }, 'secret-1', { fetch: over })
    const given = callOf(operation, { id }, { outputSchema, from: FROM, ...call })
    const outcome = await (call.attemptId ? connector.write(given) : connector.read(given))
    return { outcome, seen, said }
  }

  test('a read says the number of its run and an action that of the attempt, behind the sign-in and also when the call goes on to another page', async () => {
    const read = await ask({ number_header: 'X-Correlation-ID' }, {})
    expect([read.outcome.kind, read.said('x-correlation-id'), read.seen[0]!.headers.get('authorization')]).toEqual(['done', ['GET r-1: run-7'], 'Bearer secret-1'])
    const write = await ask({ number_header: 'X-Correlation-ID' }, { attemptId: 'attempt-9' }, { method: 'POST', path: '/records' })
    expect([write.outcome.kind, write.said('x-correlation-id')]).toEqual(['done', ['POST records: attempt-9']])
    expect((await ask({ number_header: 'X-Correlation-ID' }, {}, undefined, 'moved')).said('x-correlation-id')).toEqual(['GET moved: run-7', 'GET r-1: run-7'])
  })

  test('without the setting nothing of it goes out, and with it nothing when no run stands behind the call', async () => {
    for (const { seen } of [await ask({}, {}), await ask({}, { attemptId: 'attempt-9' }, { method: 'POST', path: '/records' })]) expect(JSON.stringify(seen.map(({ headers }) => [...headers]))).not.toMatch(/run-7|attempt-9/)
    expect((await ask({ number_header: 'X-Correlation-ID' }, { from: undefined })).said('x-correlation-id')).toEqual(['GET r-1: null'])
  })

  test('the key against repeats, and what the package writes into this header, stay', async () => {
    const keyed = { method: 'POST', path: '/records', key_sent_as: { header: 'X-Request-Id' } }
    expect((await ask({ number_header: 'x-request-id' }, { attemptId: 'attempt-9', key: 'nxg-1' }, keyed)).said('x-request-id')).toEqual(['POST records: nxg-1'])
    const own = { method: 'GET', path: '/records/{id}', headers: { 'X-Request-Id': 'of-the-package' } }
    expect((await ask({ number_header: 'x-request-id' }, {}, own)).said('x-request-id')).toEqual(['GET r-1: of-the-package'])
  })
})

test('a ready connection, with each of its calls, and never to a store of files beside the system', async () => {
  const system = await OddSystem.open()
  closing.push(() => system.close())
  system.accounts.set('key-of-mia', 'mia')
  const settings = { ...settingsAt(system.url), number_header: 'X-Correlation-ID' }
  expect(appSettingsProblem(settings)).toMatch(/has no system "odd"/)
  const connector = connectorTo({ odd: { settings, secret: 'key-of-mia' } })
  const outputSchema = { type: 'object', properties: { id: appText }, required: ['id'] }
  expect(await connector.read(appCall('read-record', { id: 'r-1' }, { outputSchema, from: FROM }))).toMatchObject({ kind: 'done' })
  expect(await connector.write(appCall('make-record', { id: 'r-2' }, { outputSchema, from: FROM, attemptId: 'attempt-9', key: 'key-1' }))).toMatchObject({ kind: 'done' })
  expect(system.calls.map(({ method, headers }) => `${method} ${headers['x-correlation-id']}`)).toEqual(['GET run-7', 'POST attempt-9'])
})

test('an MCP server, beside the headers of its protocol', async () => {
  const { over, seen, said } = line()
  const world = await openWorld({ settings: { number_header: 'X-Correlation-ID' }, connector: { fetch: over } })
  closing.push(() => world.close())
  expect(await world.connector.read(await world.call(GET, { id: 'r-1' }, { from: FROM }))).toMatchObject({ kind: 'done' })
  expect(new Set(said('x-correlation-id')).has(`POST ${seen.at(-1)!.to.split(' ')[1]}: run-7`)).toBe(true)
  seen.splice(0)
  expect(await world.connector.write(await world.call(ADD, { id: 'r-2' }, { from: FROM, attemptId: 'attempt-9' }))).toMatchObject({ kind: 'done' })
  expect(seen.at(-1)!.headers.get('x-correlation-id')).toBe('attempt-9')
})

test('without the setting none of them hears anything of it', async () => {
  const system = await OddSystem.open()
  system.accounts.set('key-of-mia', 'mia')
  const odd = connectorTo({ odd: { settings: settingsAt(system.url), secret: 'key-of-mia' } })
  expect(await odd.read(appCall('read-record', { id: 'r-1' }, { outputSchema: { type: 'object', properties: { id: appText }, required: ['id'] }, from: FROM }))).toMatchObject({ kind: 'done' })
  const [tools, other] = [line(), line()]
  const server = await openWorld({ connector: { fetch: tools.over } })
  expect(await server.connector.read(await server.call(GET, { id: 'r-1' }, { from: FROM }))).toMatchObject({ kind: 'done' })
  const agent = await agentWorld({ fetch: other.over }, {})
  expect(await agent.connector.read(agent.read({ from: FROM }))).toMatchObject({ kind: 'done' })
  closing.push(() => system.close(), () => server.close(), () => agent.close())
  const went = [...system.calls.map(({ headers }) => JSON.stringify(headers)), ...[...tools.seen, ...other.seen].map(({ headers }) => JSON.stringify([...headers]))]
  expect(went.length).toBeGreaterThan(3)
  expect(went.filter((headers) => headers.includes('run-7'))).toEqual([])
})

test('an agent of another platform', async () => {
  const { over, seen } = line()
  const world = await agentWorld({ fetch: over }, { number_header: 'X-Correlation-ID' })
  closing.push(() => world.close())
  expect(await world.connector.read(world.read({ from: FROM }))).toMatchObject({ kind: 'done' })
  expect(seen.filter(({ to }) => to.startsWith('POST')).map(({ headers }) => headers.get('x-correlation-id'))).toContain('run-7')
})

describe('the settings', () => {
  const problems = (more: JsonObject) => [
    httpSettingsProblem({ url: 'https://ledger.example.com', sign_in: 'none', ...more }),
    mcpSettingsProblem({ url: 'https://tools.example.com/mcp', sign_in: 'none', ...more }),
    problemIn(A2aSettingsSchema, { url: 'https://freight.example.com/card.json', sign_in: 'none', ...more }),
    appSettingsProblem({ app: 'todoist', sign_in: 'key', ...more }),
  ]
  test.each(['X-Correlation-ID', 'x-request-id', 'client-request-id', 'X-Acme-Run'])('%s is taken by each kind', (name) => {
    expect(problems({ number_header: name })).toEqual([null, null, null, null])
  })
  test.each([
    ['Authorization', /says something else to every server/], ['Cookie', /says something else/], ['Idempotency-Key', /says something else/], ['X-Api-Key', /says something else/], ['Host', /says something else/], ['User-Agent', /says something else/],
    ['traceparent', /has a form of its own/], ['X-Amzn-Trace-Id', /has a form of its own/], ['', /not the name of a header/], ['x y', /not the name of a header/], ['x\r\nAuthorization', /not the name of a header/], ['ü', /not the name of a header/], ['x'.repeat(101), /not the name of a header/],
  ])('%p is refused by each kind', (name, why) => {
    for (const problem of problems({ number_header: name })) expect(problem).toMatch(why)
  })
  test('the header of the secret, and one that comes with the start of a run, hold no number', () => {
    const header = { sign_in: { header: 'X-Shop-Key2' }, number_header: 'x-shop-key2' }
    expect(problems(header).slice(0, 3)).toEqual(Array.from({ length: 3 }, () => expect.stringContaining('holds the secret of the connection already')))
    expect(mcpSettingsProblem({ url: 'https://tools.example.com/mcp', sign_in: 'none', pass_on: ['X-Acme-Tenant'], number_header: 'x-acme-tenant' })).toMatch(/comes with the start of a run already/)
  })
})
