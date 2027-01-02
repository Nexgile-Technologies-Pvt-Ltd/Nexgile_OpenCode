/**
 * Every route while the database is away, and when the line to it breaks in the middle of a request (END-5). Whoever asks hears in one sentence that the
 * Runtime cannot reach it and when to come again, and never that something went wrong in the Runtime. The same request is answered as always when the
 * database is back. While the database answers and takes no changes, whatever reads goes on, and each change hears that. `every-route.integration.ts` says who may call a route, `route-fixtures.ts` makes the requests.
 *
 * The line breaks at three places of each route here. `EVERY_PLACE=1` takes each thing that the program says to the database, which is an hour of work.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type Role, ROLES } from '@nexgile/agent-runtime/store'
import type { Route } from '../http/routes.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { type Cable, cable } from './cable.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { PARTS_IN_FILE, PARTS_TO_TURN, ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type LogLine, type TestInstallation, withFeatures } from './test-program.ts'
import { GRANT, workerConnection } from './worker-calls.ts'

const DOOR = { package: 'no-package', agent: 'no-agent', workflow: 'no-workflow' }

let t: TestInstallation
let way: Cable
let program: Program
let keys: Record<'worker' | 'outside_agent' | 'memory', TestCaller>
const people = new Map<string, TestCaller>()

async function open(): Promise<void> {
  t = await createInstallation((text) => withPeopleInMemory(withFeatures(...PARTS_IN_FILE)(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n') + 'proxies: 1\n', undefined, { off: PARTS_TO_TURN })
  way = await cable(t.env.DB_URL!)
  t.env.DB_URL = way.through(t.env.DB_URL!)
  // a file of runs that was being made when the line broke is taken up again soon
  program = await t.start({ connectionsIn: 'database', channels: madeUpChannels(), runFileTimes: { roundMs: 20, takenMs: 100 } })
  people.clear()
  await workerConnection(program, 'finance')
  keys = {
    worker: await addKey(program, 'finance', 'worker', { worker: GRANT }),
    outside_agent: await addKey(program, 'finance', 'agent', { agent: DOOR }),
    memory: await addKey(program, 'finance', 'memory', { memory: { read: ['customer'], write: ['customer'] } }),
  }
}

/** Somebody who may. */
async function callerOf(id: string): Promise<{ caller: TestCaller; roles: readonly string[] }> {
  const { who, onlyFor, endsSession } = ROUTE_FIXTURES[id]!
  if (who === 'worker' || who === 'outside_agent' || who === 'memory') return { caller: keys[who], roles: [who] }
  const may = onlyFor ?? (typeof who === 'string' ? ROLES : who)
  const role: Role = may.includes('administrator') ? 'administrator' : may[0]!
  const known = people.get(role)
  if (known && !endsSession) return { caller: known, roles: [role] }
  const caller = await addPerson(program, endsSession ? `${role}-${id}` : role, { finance: [role] })
  if (!endsSession) people.set(role, caller)
  return { caller, roles: [role] }
}

/** It says in its own words which part is not ready. */
const IN_OWN_WORDS = 'health.ready'
/** These say what they have to say without the database. */
const WITHOUT_IT = ['a2a.agents', 'a2a.keys', 'api.describe', 'events.take_of_connection', 'file_links.open', 'grpc.file', 'health.live', 'my_connections.complete', 'my_connections.page', 'notices.drive', 'notices.sharepoint', 'oauth_client.document', 'other_agents.called', 'sign_in.begin', 'sign_in.complete', 'visitors.window']

/** These only give something out, and write first who got it, take a code that holds once, or make the file: without that nobody gets it. */
const WRITES_FIRST = ['kept.get', 'knowledge_bases.whole_file', 'knowledge_facts.whole_file', 'memory.get', 'memory_entries.find', 'memory_entries.get', 'memory_entries.list', 'my_channel_links.page', 'person_requests.copy', 'quality_rounds.file', 'rechecks.file', 'recovery.get', 'start_lists.file']

const request = async (id: string) => {
  const { caller, roles } = await callerOf(id)
  return { caller, ...(await ROUTE_FIXTURES[id]!.request(program, roles, caller)) }
}
type Asked = Awaited<ReturnType<typeof request>>
const ask = ({ method }: Route, { caller, path, body, headers }: Asked) => call(program, caller, method, path, body, headers)

/**
 * As some providers do when the disk is nearly full, and as it is for a program that stands in front of the copy after the server has moved: every connection
 * is a new one, can read, and is refused each change.
 */
async function takesChanges(takes: boolean): Promise<void> {
  const [{ name }] = (await t.owner`select current_database() as name`) as [{ name: string }]
  await t.owner.unsafe(`alter database "${name}" ${takes ? 'reset default_transaction_read_only' : 'set default_transaction_read_only = on'}`)
  way.cut()
  way.mend()
}

/** Until the program says that it is ready again: what makes the next request goes over the same lines. And nobody may have more than three files of runs on their way. */
async function ready(): Promise<void> {
  for (const until = Date.now() + 15_000; (await call(program, NOBODY, 'GET', '/health/ready')).status !== 200; await Bun.sleep(25)) if (Date.now() > until) throw new Error('The program does not get ready again')
  for (const until = Date.now() + 15_000; (await t.owner`select 1 from run_files where ended_at is null limit 1`).length > 0; await Bun.sleep(25)) if (Date.now() > until) throw new Error('A file of runs is not made to its end')
}

/** The line in the log about an answer that broke off. Whoever reads the answer hears of it a moment before. */
async function brokeOff(from: number, route: string): Promise<LogLine | undefined> {
  for (const until = Date.now() + 2_000; ; await Bun.sleep(10)) {
    const found = t.lines.slice(from).find((line) => line.event === 'answer_broke_off' && line.route === route)
    if (found || Date.now() > until) return found
  }
}

/** For what a person asks about their data the program looks through every run of the area: these come before the others make runs, as in `every-route`. */
const isAboutPerson = (id: string): boolean => /^(?:danger_reports|person_(?:asks|requests))\./.test(id)
const inOrder = [...ROUTES.filter(({ id }) => isAboutPerson(id)), ...ROUTES.filter(({ id }) => !isAboutPerson(id))]
/** Each part has a database of its own. */
const PARTS = 5
/** As many requests find no database at the same moment: each of them waits for it for five seconds. */
const AT_ONCE = 32
const PLACES = process.env.EVERY_PLACE ? Infinity : 3

describe.each(Array.from({ length: PARTS }, (_, part) => [part + 1, part] as const))('part %d', (_, part) => {
  const routes = inOrder.slice(Math.floor((inOrder.length * part) / PARTS), Math.floor((inOrder.length * (part + 1)) / PARTS))
  beforeAll(open, 60_000)
  afterAll(async () => {
    way.mend()
    await t.drop()
    way.close()
  })

  test.each(Array.from({ length: Math.ceil(routes.length / AT_ONCE) }, (_, at) => [at + 1, routes.slice(at * AT_ONCE, (at + 1) * AT_ONCE)] as const))('the database is away: %d', async (_, some) => {
    const requests: Asked[] = []
    for (const { id } of some) requests.push(await request(id))
    way.cut()
    const answers = await Promise.all(some.map((route, at) => ask(route, requests[at]!))).finally(() => way.mend())
    await ready()
    const found: Record<string, unknown> = {}
    const right: Record<string, unknown> = {}
    for (const [at, route] of some.entries()) {
      const { id } = route
      const { status } = ROUTE_FIXTURES[id]!
      const away = answers[at]!
      // what the others of these routes have done meanwhile can be in the way of this one
      const first = await ask(route, requests[at]!)
      const after = first.status === status ? first : await ask(route, await request(id))
      // the second one: it waited for a connection behind others that waited for the database
      const says = /cannot reach its database now|or its database does not answer/.test(JSON.stringify(away.body))
      found[id] = { away: away.status, again: away.headers.get('retry-after'), says, after: after.status }
      right[id] = WITHOUT_IT.includes(id) ? { away: status, again: null, says: false, after: status } : id === IN_OWN_WORDS ? { away: 503, again: null, says: false, after: status } : { away: 503, again: '5', says: true, after: status }
    }
    expect(found).toEqual(right)
  }, 120_000)

  test.each(Array.from({ length: Math.ceil(routes.length / AT_ONCE) }, (_, at) => [at + 1, routes.slice(at * AT_ONCE, (at + 1) * AT_ONCE)] as const))('the database takes no changes: %d', async (_, some) => {
    const requests: Asked[] = []
    for (const { id } of some) requests.push(await request(id))
    // everybody was here two minutes ago: that somebody is here again would be written down now
    await t.owner`update sign_ins set last_seen_at = last_seen_at - interval '2 minutes'`
    await t.owner`update access_keys set last_used_at = last_used_at - interval '2 minutes'`
    await takesChanges(false)
    const from = t.lines.length
    // null: a download that had begun breaks off
    const answers = await Promise.all(some.map((route, at) => ask(route, requests[at]!).catch(() => null))).finally(() => takesChanges(true))
    await ready()
    const found: Record<string, unknown> = {}
    const right: Record<string, unknown> = {}
    for (const [at, { id, method }] of some.entries()) {
      const { status } = ROUTE_FIXTURES[id]!
      const answer = answers[at]
      const first = await ask(some[at]!, requests[at]!)
      const after = first.status === status ? first : await ask(some[at]!, await request(id))
      const refused = { status: 503, reason: 'no_changes', again: '5' }
      const said = answer === null ? ((await brokeOff(from, id)) && refused) : answer!.status === 503 ? { status: 503, reason: answer!.body.error.reason ?? answer!.body.error.data?.reason, again: answer!.headers.get('retry-after') } : { status: answer!.status }
      // why it did not work afterwards, for whoever reads the failure
      found[id] = { id, said, after: after.status, ...(after.status !== status && { why: after.body }) }
      // what reads answers as always. Of the others some have nothing to change here, or find a mistake before that
      const canAnswer = WRITES_FIRST.includes(id) ? false : method === 'GET' || answer?.status === status
      right[id] = { id, said: canAnswer ? { status } : refused, after: status }
    }
    expect(found).toEqual(right)
  }, 120_000)

  test.each(routes.filter(({ id }) => !WITHOUT_IT.includes(id)).map((route) => [route.id, route] as const))('the line breaks in the middle of %s', async (id, route) => {
    const entry = ROUTE_FIXTURES[id]!
    const { status } = entry
    const whole = await request(id)
    const counted = way.breakAt(Infinity, false)
    await ask(route, whole)
    const { said } = counted()
    const step = Math.max(1, said / PLACES)
    for (let place = step; place <= said; place += step) {
      const isHeard = Math.round(place) % 2 === 1
      const asked = await request(id)
      const over = way.breakAt(Math.round(place), isHeard)
      const from = t.lines.length
      const answer = await ask(route, asked).catch(() => null)
      over()
      // a download that has begun breaks off, so that nobody takes half of it for the whole
      if (answer === null) expect(await brokeOff(from, id)).toMatchObject({ code: 'unreachable' })
      // the one before may still be at work with what it was asked for
      else if (answer.status !== status && answer.body.error?.code !== 'conflict') expect({ place, isHeard, status: answer.status, body: answer.body }).toMatchObject({ status: 503 })
      await ready()
      // what the first one has done before the line broke can be in the way of the same once more, and that is said as always
      const after = await ask(route, asked)
      if (after.status !== status) expect({ place, isHeard, says: after.body.error?.code ?? 'done' }).toEqual({ place, isHeard, says: expect.stringMatching(entry.endsSession ? /^not_signed_in$/ : /^(?:conflict|not_found|done)$/) })
    }
  }, 600_000)
})
