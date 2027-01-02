/**
 * Every route, called with what a broken program or a stranger sends: a field that is missing or of another kind, a text that is too long
 * or that the database cannot hold, a body that is no JSON. Each request is the one of `route-fixtures.ts` with one thing wrong, so a new
 * route is in here with its first day. No answer may be a failure of the program, tell something of its inside, or take long, and what was
 * refused has changed nothing.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { z } from 'zod'
import type { Route } from '../http/routes.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addKey, addPerson, NOBODY, type TestCaller } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { PARTS_IN_FILE, ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { GRANT, workerConnection } from './worker-calls.ts'

setDefaultTimeout(120_000)

const nested = (levels: number): unknown => Array.from({ length: levels }).reduce<unknown>((inner) => ({ a: [inner] }), 1)
/** The `next` of a list of facts as somebody could make it themselves, with what the database does not hold. */
const PLACES = [{ count: 2 ** 53 - 1, document: crypto.randomUUID() }, { part: 2 ** 53 - 1, id: '1' }, { key: 'a\0b', id: '1' }].map((place) => Buffer.from(JSON.stringify(place)).toString('base64url'))
/** The first six are none that the database can hold, or name a time that it does not have. */
const TEXTS = [
  '\0', 'a\0b', 'a\ud800', '\udc00\ud800', '0000-01-01', '+275760-09-13T00:00:00.000Z~x',
  '', ' ', '\n', '2026-02-30', '9999-12-31T23:59:59.999Z~x', '-1', '1e999', '9223372036854775808', '👩‍👩‍👧', '\u202eabc', "'; drop table runs; --", '%', '../../etc/passwd', '__proto__', 'constructor', 'x'.repeat(5_000),
  ...PLACES,
]
const VALUES: readonly unknown[] = [
  ...TEXTS, 'y'.repeat(200_000), null, true, 0, -1, 1.5, 2 ** 53, 1e308, [], {}, [null], ['\0'], { '\0': 1 }, { 'a\ud800': 'b' }, JSON.parse('{"__proto__":{"a":1}}'), { constructor: 1 }, Array(5_000).fill('a'), nested(10_000),
]
const SEGMENTS = ['9007199254740991', '%00', 'a%00b', '%', '%ff', '%ED%A0%80', '%2E%2E', '..%2F..%2Fetc', "'", '%0a', '%F0%9F%91%A9', '__proto__', 'x'.repeat(5_000)]
const BODIES = ['', '{', '\0', '{}{}', 'NaN', '"\\ud800"', '['.repeat(100_000), `${'['.repeat(20_000)}${']'.repeat(20_000)}`, new Uint8Array([0xff, 0xfe, 0x7b]), new Uint8Array([0x1f, 0x8b, 0, 0])]
/** What says how the program is made, or what the database said. */
const INSIDE = /node_modules|\/home\/|\.ts:\d|SQLSTATE|PostgresError|relation "|violates|is not a function|undefined is not|\[object Object\]/

interface Wrong { what: string; path: string; body?: unknown; raw?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string> }
type Good = Awaited<ReturnType<(typeof ROUTE_FIXTURES)[string]['request']>>

const fieldsOf = (schema: z.ZodType | undefined): string[] => {
  const names = ({ properties = {}, anyOf = [], allOf = [] }: { properties?: object; anyOf?: object[]; allOf?: object[] }): string[] => [...Object.keys(properties), ...[...anyOf, ...allOf].flatMap(names)]
  return schema ? [...new Set(names(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })))] : []
}

/** `body` with another value at each of its places, three levels deep; and without each of them. */
function* changed(body: unknown, more: readonly string[], change: (inner: unknown) => Iterable<[string, unknown]>, level = 0): Generator<[string, unknown]> {
  if (typeof body !== 'object' || body === null || level === 3) return
  const with_ = (name: string, value: unknown) => (Array.isArray(body) ? body.with(Number(name), value) : { ...body, [name]: value })
  for (const name of new Set([...Object.keys(body), ...(Array.isArray(body) ? [] : more)])) {
    const inner = (body as Record<string, unknown>)[name]
    for (const [what, value] of [...change(inner), ...changed(inner, [], change, level + 1)]) yield [`${name}.${what}`, with_(name, value)]
    if (!Array.isArray(body) && name in body) yield [`without ${name}`, Object.fromEntries(Object.entries(body).filter(([one]) => one !== name))]
  }
}

function* wrongRequests(route: Route, good: Good): Generator<Wrong> {
  const [path = '', query = ''] = good.path.split('?')
  const say = (value: unknown) => JSON.stringify(value).slice(0, 40)
  for (const [at, segment] of route.path.split('/').entries()) {
    if (!segment.startsWith(':') || segment === ':area') continue
    for (const instead of SEGMENTS) yield { ...good, what: `${segment} ${instead.slice(0, 20)}`, path: `${path.split('/').with(at, instead).join('/')}?${query}` }
  }
  for (const name of new Set([...new URLSearchParams(query).keys(), ...fieldsOf(route.query)])) {
    const others = new URLSearchParams([...new URLSearchParams(query)].filter(([one]) => one !== name))
    yield { ...good, what: `without ?${name}`, path: `${path}?${others}` }
    for (const text of TEXTS) yield { ...good, what: `?${name} ${say(text)}`, path: `${path}?${others}&${new URLSearchParams({ [name]: text })}` }
    for (const raw of ['%', '%ff', `x&${name}=y`]) yield { ...good, what: `?${name}=${raw}`, path: `${path}?${others}&${name}=${raw}` }
  }
  if (route.body) {
    for (const value of VALUES) yield { ...good, what: `the body ${say(value)}`, body: value }
    for (const [what, body] of changed(good.body, fieldsOf(route.body), () => VALUES.map((value) => [say(value), value]))) yield { ...good, what, body }
    for (const raw of BODIES) yield { ...good, what: `the bytes ${say(String(raw))}`, raw }
    for (const type of ['', 'text/plain', 'application/jsonx', 'application/x-www-form-urlencoded']) yield { ...good, what: `the type "${type}"`, headers: { ...good.headers, 'content-type': type } }
  }
  yield { ...good, what: 'odd headers', headers: { ...good.headers, 'accept-language': 'ÿ;q=9, *', 'if-none-match': '"x', range: 'bytes=9-1', 'idempotency-key': 'é'.repeat(300), 'last-event-id': '-1' } }
}

let t: TestInstallation
let program: Program
let people: Record<'person' | 'worker' | 'outside_agent' | 'memory' | 'anyone', TestCaller>
beforeAll(async () => {
  // a database of this machine can be tried: the settings file allows it
  t = await createInstallation((text) => withPeopleInMemory(withFeatures(...PARTS_IN_FILE)(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n') + 'proxies: 1\n')
  program = await t.start({ connectionsIn: 'database', channels: madeUpChannels() })
  await workerConnection(program, 'finance')
  people = {
    person: await addPerson(program, 'Mia', { finance: ['approver', 'builder', 'operator', 'auditor', 'administrator'] }),
    worker: await addKey(program, 'finance', 'worker', { worker: GRANT }),
    outside_agent: await addKey(program, 'finance', 'agent', { agent: { package: 'no-package', agent: 'no-agent', workflow: 'no-workflow' } }),
    memory: await addKey(program, 'finance', 'memory'),
    anyone: NOBODY,
  }
})
afterAll(() => t?.drop())

/** Whoever has no key comes from another network each time. Those of one network may ask so often in a minute, and behind that limit no route looks at what somebody sends. */
let networks = 0
const fromAnother = (): Record<string, string> => ({ 'x-forwarded-for': `10.${(++networks >> 16) & 255}.${(networks >> 8) & 255}.${networks & 255}` })

async function send({ path, body, raw, headers }: Wrong | Good & { raw?: undefined }, { method, file: whole, pieces, who }: Route, caller: TestCaller): Promise<{ status: number; text: string; ms: number }> {
  const began = performance.now()
  const file = whole ?? pieces
  const type = raw !== undefined || (body !== undefined && !file) ? 'application/json' : [file?.type].flat()[0]
  const sent = raw ?? (body === undefined || body instanceof Blob ? body : body instanceof Uint8Array ? Uint8Array.from(body) : JSON.stringify(body))
  const response = await fetch(`${program.url}${path}`, { method, headers: { ...caller.headers, ...(type === undefined || method === 'GET' ? {} : { 'content-type': type }), ...headers, ...(who.kind === 'anyone' && fromAnother()) }, body: sent, redirect: 'manual' })
  return { status: response.status, text: await wordsOf(response), ms: performance.now() - began }
}

/** Some routes wait for the end of what they have begun, ten seconds when nobody says how long. On a busy machine it takes them. */
const WAITS_MS = 12_000

/** A stream of events stays open for minutes, so only its beginning is read. */
async function wordsOf(response: Response): Promise<string> {
  if (!response.headers.get('content-type')?.startsWith('text/event-stream')) return await response.text()
  const reader = response.body!.getReader()
  const { value } = await reader.read()
  await reader.cancel()
  return new TextDecoder().decode(value)
}

/** The runs and the conversations that a fixture or a request before has started go on, and what they do is counted. */
const GOES_ON = ['conversation_events', 'run_events', 'run_steps', 'event_counts', 'unsent_events', 'studio_days', 'studio_agent_days', 'studio_agents', 'case_signs', 'hidden_values', 'run_news', 'run_news_unnumbered']
/**
 * A file that was deleted, or whose document is read, is gone at once. Its row goes in the background, many of them one after the other. And
 * the Runtime itself tests a connection whose system has refused a step of such a run. What a person has tested has their name.
 */
const STILL_THERE: Record<string, string> = { files: " where state <> 'gone'", connection_tests: ' where tested_by is not null' }
/** How many rows each table has: a request that was refused adds none and takes none away. */
async function rows(): Promise<Record<string, number>> {
  const tables = (await t.owner`select tablename as name from pg_tables where schemaname = 'public' order by 1`) as Array<{ name: string }>
  const [counted] = (await t.owner.unsafe(`select ${tables.filter(({ name }) => !GOES_ON.includes(name)).map(({ name }) => `(select count(*)::int from ${name}${STILL_THERE[name] ?? ''}) as ${name}`).join(', ')}`)) as Array<Record<string, number>>
  return { ...counted }
}

/** The documents that good requests have brought to a knowledge base are read in the background, and each makes a version. Its questions are measured there, too, and its websites read. */
async function untilRead(): Promise<void> {
  for (const until = performance.now() + 60_000; performance.now() < until; await Bun.sleep(50)) {
    const [open] = (await t.owner`select (select count(*)::int from knowledge_changes where ended_at is null) + (select count(*)::int from knowledge_items where state = 'waiting')
      + (select count(*)::int from knowledge_measurements where state = 'open') + (select count(*)::int from knowledge_drafting where ended_at is null)
      + (select count(*)::int from knowledge_readings where state = 'open') as n`) as Array<{ n: number }>
    if (open!.n === 0) return
  }
  throw new Error('The documents of the knowledge bases are not read, or their questions not measured, after a minute.')
}

describe('a wrong request', () => {
  test.each(ROUTES.filter(({ id }) => id !== 'sign_in.end').map((route) => [route.id, route] as const))('to %s', async (id, route) => {
    const fixture = ROUTE_FIXTURES[id]!
    const caller = fixture.who === 'anyone' || fixture.who === 'worker' || fixture.who === 'outside_agent' || fixture.who === 'memory' ? people[fixture.who] : people.person
    const good = await fixture.request(program, ['approver'], caller)
    const all = [...wrongRequests(route, good)]
    const bad: string[] = []
    /** Sends them, a few at the same time, and gives those that were refused for what they are. */
    const look = async (requests: readonly Wrong[]): Promise<Wrong[]> => {
      const refused: Wrong[] = []
      for (let from = 0; from < requests.length; from += 8) {
        await Promise.all(requests.slice(from, from + 8).map(async (wrong) => {
          const { status, text, ms } = await send(wrong, route, caller)
          if (status === 429 && route.who.kind === 'anyone') bad.push(`${wrong.what}: a limit, so nobody has looked at it`)
          if (status >= 500 || (status >= 400 && INSIDE.test(text)) || ms > (wrong.what === 'without ?wait' ? WAITS_MS : 5_000)) bad.push(`${wrong.what}: ${status} after ${Math.round(ms)} ms: ${text.slice(0, 200)}`)
          if ([400, 413, 415].includes(status)) refused.push(wrong)
        }))
      }
      return refused
    }
    const refused = await look(all)
    // Once more, without those that were good enough. Something in the background can write a row in the same moment, but not in the same moment each time.
    let still: Wrong[] = []
    for (let round = 1; round <= 3; round++) {
      await untilRead()
      const before = await rows()
      still = await look(refused)
      const after = await rows()
      if (round === 3) expect(after).toEqual(before)
      if (Bun.deepEquals(after, before)) break
    }
    // one that was good enough has done something with the thing, and the same request once more hears that it is done: these are sent for a new thing
    const others = refused.filter((one) => !still.includes(one))
    if (others.length > 0) {
      const anew = [...wrongRequests(route, await fixture.request(program, ['approver'], caller))]
      expect((await look(others.map((one) => anew[all.indexOf(one)]!))).map(({ what }) => what).sort()).toEqual(others.map(({ what }) => what).sort())
    }
    expect(bad).toEqual([])
    // the program is as well as before
    expect((await fetch(`${program.url}/health/ready`)).status).toBe(200)
    if (route.body && Object.keys(good.body as object).length > 0) expect(refused.length).toBeGreaterThan(10)
  })

  test('with a text that the database cannot hold says in which field it stands', async () => {
    const area = '/api/v1/areas/finance'
    const said = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${program.url}${area}${path}`, { method, headers: { ...people.person.headers, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      return [response.status, ((await response.json()) as { error: { fields?: unknown } }).error.fields]
    }
    const why = 'has a sign in it that cannot be saved'
    expect(await said('POST', '/my-connections/a%00b/connect')).toEqual([400, [{ field: 'connection', message: why }]])
    expect(await said('GET', '/find-person?email=a%00b@acme.test')).toEqual([400, [{ field: 'email', message: why }]])
    expect(await said('POST', '/pages/find', { connection: 'a\0b', question: 'returns' })).toEqual([400, [{ field: 'connection', message: why }]])
    expect(await said('POST', '/recovery/open', { reason: 'a\ud800' })).toEqual([400, [{ field: 'reason', message: why }]])
    expect(await said('GET', '/runs?before=%2B275760-09-13T00:00:00.000Z~x')).toEqual([400, [{ field: 'before', message: 'is not one that a list has given' }]])
  })
})

test('nothing in the log says that the program failed', () => {
  // a page that says of itself that it broke is heard, whatever it says
  expect(t.lines.filter(({ level, event }) => level === 'error' && event !== 'page_broke')).toEqual([])
})
