/**
 * ACR-9 (#2464): a question hurts no source. Two copies of the platform ask one PostgreSQL, whose views take a moment to answer, and what runs there is counted in that database itself: never
 * more than its budget, people before programs, and nothing that somebody stopped. `LOAD_SECONDS=600` and `STOPS=100` for the long run.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import net from 'node:net'
import { DATA_LIMITS, type DataBudget, type DataConnection, type DataCosts, type DataQuestion } from '@nexgile/platform-client'
import { addMember, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { ask, type Asking, lookAhead } from '../ask.ts'
import { type DataEnv, MAP_FLAG } from '../env.ts'
import { type DataWorld, dataWorld, openShop, PASSWORD } from './data-world.ts'

const LOAD_SECONDS = Number(process.env.LOAD_SECONDS ?? 12)
const STOPS = Number(process.env.STOPS ?? 12)
/** Views of the shop that take so many thousandths of a second. */
const NAPS = [50, 400, 2_000, 30_000] as const
const NAP = (ms: (typeof NAPS)[number]) => `select n from sales.nap_${ms}`
/** A question that leaves a sign in the source, in case that it gets there. */
const MARK = 'select n from sales.mark'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let other: { app: WorldApp; env: DataEnv }
const people: Person[] = []

const mapFlag = async (isOn: boolean) => {
  await x.w.t.admin`
    insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()
}
const person = async (): Promise<Person> => {
  const one = await x.w.signIn(`asks-${people.length}@a.test`)
  await addMember(x.w, x.A, one, 'editor')
  people.push(one)
  return one
}

beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  await shop.admin.query(`create view sales.mark as select 1 as n from pg_advisory_lock_shared(9464); grant select on sales.mark to ${shop.reader}`)
  for (const ms of NAPS) await shop.admin.query(`create view sales.nap_${ms} as select 1 as n from pg_sleep(${ms / 1000}); grant select on sales.nap_${ms} to ${shop.reader}`)
  other = x.makeApp()
  await mapFlag(true)
  for (let n = 0; n < 12; n++) await person()
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)
beforeEach(async () => {
  await mapFlag(true)
})

/** Statements that the source has in work now, as it says itself. */
const running = async (): Promise<number> => Number((await shop.admin.query(`select count(*) from pg_stat_activity where state = 'active' and usename = $1`, [shop.reader])).rows[0].count)
/** How many sessions of the source have answered `MARK`: each keeps its sign until it is closed. */
const marks = async (): Promise<number> => Number((await shop.admin.query(`select count(*) from pg_locks l join pg_database d on d.oid = l.database where d.datname = current_database() and l.locktype = 'advisory' and l.objid = 9464`)).rows[0].count)
async function until(what: () => Promise<boolean> | boolean, ms = 15_000): Promise<number> {
  const begun = Date.now()
  while (!(await what())) {
    if (Date.now() > begun + ms) throw new Error('it did not happen in time')
    await Bun.sleep(20)
  }
  return Date.now() - begun
}
const made = (budget: Partial<DataBudget> = {}, more: Parameters<DataWorld['change']>[1] = {}): Promise<DataConnection> =>
  x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] }, limits: { seconds: 60, rows: 10, bytes: 1e14, personDayBytes: 1e14, asksWithoutEstimate: true }, budget: { atOnce: 3, hourMinutes: null, peopleOnly: null, ...budget }, ...more })
const asking = (connectionId: string, statement: string, more: Partial<Asking> = {}): Asking => ({
  orgId: x.A, connectionId, questionId: Bun.randomUUIDv7(), userId: x.P.editor.userId, manages: false, workspaceId: null, sessionId: null, title: 'Load', statement, ...more,
})
const never = new AbortController().signal
const questionOf = async (id: string) => ((await x.w.t.admin`select state, reason, message, ms, is_program as "isProgram" from data_questions where id = ${id}`) as Array<{ state: string; reason: string | null; message: string | null; ms: number | null; isProgram: boolean }>).map((row) => ({ ...row }))[0]
const linesAt = async (connectionId: string) => ((await x.w.t.admin`select id, took_at is not null as has, seen_at as seen from data_turns where connection_id = ${connectionId} order by asked_at`) as Array<{ id: string; has: boolean; seen: Date }>).map((row) => ({ ...row }))
const ends = async (connectionId: string) => until(async () => (await linesAt(connectionId)).length === 0 && (await running()) === 0, 60_000)
/** Counts while `work` goes on how many statements the source has at the same time. */
async function most(work: Promise<unknown>): Promise<{ most: number; looks: number }> {
  const seen = { most: 0, looks: 0, isOver: false }
  void work.finally(() => { seen.isOver = true }).catch(() => undefined)
  while (!seen.isOver) {
    seen.most = Math.max(seen.most, await running())
    seen.looks++
    await Bun.sleep(5)
  }
  await work
  return seen
}
const p95 = (numbers: readonly number[]): number => numbers.toSorted((a, b) => a - b)[Math.min(numbers.length - 1, Math.floor(numbers.length * 0.95))]!

describe('the budget of a source', () => {
  test(`holds over two copies of the platform, with many people and programs at once, for ${LOAD_SECONDS} s`, async () => {
    const connection = await made({ atOnce: 4 })
    while (people.length < 50) await person()
    const end = Date.now() + LOAD_SECONDS * 1_000
    const asked = { ok: 0, no: new Map<string, number>() }
    const copies = [x.env, other.env]
    const one = async (n: number, isProgram: boolean) => {
      while (Date.now() < end) {
        const { question } = await ask(copies[n % 2]!, asking(connection.id, NAP(n % 3 === 0 ? 400 : 50), { userId: people[n]!.userId, isProgram }), never)
        if (question.state === 'ok') asked.ok++
        else asked.no.set(question.reason ?? question.state, (asked.no.get(question.reason ?? question.state) ?? 0) + 1)
      }
    }
    const seen = await most(Promise.all([...people.slice(0, 50).map((_, n) => one(n, false)), ...Array.from({ length: 20 }, (_, n) => one(n, true))]))
    console.log(`${asked.ok} answers in ${LOAD_SECONDS} s from 50 people and 20 programs, at most ${seen.most} of 4 at the same time in ${seen.looks} looks; not answered: ${JSON.stringify([...asked.no])}`)
    expect(seen.most).toBe(4)
    expect(asked.no.size).toBe(0)
    expect(asked.ok).toBeGreaterThan(LOAD_SECONDS * 5)
    await ends(connection.id)
  }, (LOAD_SECONDS + 90) * 1_000)

  test('nobody has all places: one person gets three, and somebody else the next one at once', async () => {
    const connection = await made({ atOnce: 4 })
    const first = people[0]!
    const many = Array.from({ length: 5 }, () => ask(x.env, asking(connection.id, NAP(2_000), { userId: first.userId, waitsForPlaceMs: 60_000 }), never))
    await until(async () => (await running()) === 3)
    await Bun.sleep(700)
    expect(await running()).toBe(3)
    const begun = Date.now()
    const { question } = await ask(other.env, asking(connection.id, NAP(50), { userId: people[1]!.userId }), never)
    expect(question.state).toBe('ok')
    expect(Date.now() - begun).toBeLessThan(1_500)
    expect((await Promise.all(many)).map(({ question: one }) => one.state)).toEqual(Array.from({ length: 5 }, () => 'ok'))
  }, 60_000)

  test('whoever waits sees in the list how many come before them, and nobody else sees that somebody waits', async () => {
    const connection = await made({ atOnce: 1 })
    const ids = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const three: Array<Promise<unknown>> = []
    for (const [n, id] of ids.entries()) {
      three.push(x.api.call(people[n]!, 'POST', `${x.at(connection.id)}/questions`, { id, title: `Waits ${n}`, statement: NAP(2_000) }))
      await until(async () => (await linesAt(connection.id)).length === n + 1)
    }
    const seen = async (who: Person, id: string): Promise<DataQuestion> => (await x.call(who, 'GET', `${x.at(connection.id)}/questions/${id}`, undefined, 200)).question
    await until(async () => (await seen(people[0]!, ids[0]!)).before === null)
    expect([(await seen(people[1]!, ids[1]!)).before, (await seen(people[2]!, ids[2]!)).before]).toEqual([0, 1])
    // not by asking for the question, and not in the numbers of the source
    expect((await x.api.call(people[1]!, 'GET', `${x.at(connection.id)}/questions/${ids[2]}`)).status).toBe(404)
    expect((await x.get(connection.id, people[1]!)).load).toMatchObject({ running: null, waiting: null, hourMinutes: null })
    expect((await x.get(connection.id)).load).toMatchObject({ running: 1, waiting: 2 })
    await Promise.all(three)
    expect((await seen(people[2]!, ids[2]!)).before).toBeNull()
    await ends(connection.id)
  }, 60_000)

  test('is lowered while questions wait: those that run go on, and nobody new comes until there is room', async () => {
    const connection = await made({ atOnce: 4 })
    const all = Promise.all(Array.from({ length: 8 }, (_, n) => ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(2_000), { userId: people[n]!.userId }), never)))
    await until(async () => (await running()) === 4)
    const first = new Set((await linesAt(connection.id)).filter(({ has }) => has).map(({ id }) => id))
    expect(first.size).toBe(4)
    await x.change(connection.id, { budget: { atOnce: 1, hourMinutes: null, peopleOnly: null } })
    // the next one has its place at once when the last of the four is over, so there is no moment without a question to wait for
    await until(async () => {
      const has = (await linesAt(connection.id)).filter((line) => line.has)
      const goOn = has.filter(({ id }) => first.has(id)).length
      if (goOn > 0) expect(has.length).toBe(goOn)
      return goOn === 0
    })
    const after = await most(all)
    expect(after.most).toBe(1)
    expect((await all).every(({ question }) => question.state === 'ok')).toBe(true)
  }, 60_000)

  test('whoever loses the right while they wait gets no place, and the source never hears of the question', async () => {
    const connection = await made({ atOnce: 1 }, { audience: { of: 'people', people: [people[0]!.userId, people[1]!.userId] } })
    const holds = ask(x.env, asking(connection.id, NAP(2_000), { userId: people[0]!.userId }), never)
    await until(async () => (await running()) === 1)
    const mine = asking(connection.id, MARK, { userId: people[1]!.userId })
    const waits = ask(other.env, mine, never)
    await until(async () => (await linesAt(connection.id)).length === 2)
    await x.change(connection.id, { audience: { of: 'people', people: [people[0]!.userId] } })
    const { question, answer } = await waits
    expect([question.state, question.ms, answer]).toEqual(['stopped', null, null])
    expect((await holds).question.state).toBe('ok')
    expect(await marks()).toBe(0)
    await ends(connection.id)
  }, 60_000)

  test('two people who ask the same in the same second: the source is asked twice, and nobody gets the answer of the other', async () => {
    const connection = await made()
    const read: string[] = []
    const sessions = Object.create(x.env.sessions) as typeof x.env.sessions
    sessions.read = (...of: Parameters<typeof x.env.sessions.read>) => { read.push(of[1].questionId); return x.env.sessions.read(...of) }
    const two = [0, 1].map((n) => asking(connection.id, NAP(50), { userId: people[n]!.userId }))
    const answers = await Promise.all(two.map((one) => ask({ ...x.env, sessions }, one, never)))
    expect(read.toSorted()).toEqual(two.map(({ questionId }) => questionId).toSorted())
    expect(answers.map(({ question, answer }) => [question.person.id, answer?.rows.length])).toEqual(two.map(({ userId }) => [userId, 1]))
  }, 30_000)

  test('what one question may look at before it is asked shares its place, and a look ahead takes one of its own', async () => {
    const connection = await made({ atOnce: 1 })
    const holds = ask(x.env, asking(connection.id, NAP(2_000), { userId: people[0]!.userId }), never)
    await until(async () => (await running()) === 1)
    const begun = Date.now()
    const { no, estimate } = await lookAhead(other.env, asking(connection.id, NAP(50), { userId: people[1]!.userId }), never)
    expect([no, estimate.reason]).toEqual([null, null])
    expect(Date.now() - begun).toBeGreaterThan(1_000)
    await holds
    await ends(connection.id)
  }, 60_000)

  test('also when it goes in the very moment in which they get their place, and nobody has told this copy of it', async () => {
    const two = [people[0]!.userId, people[1]!.userId]
    const connection = await made({ atOnce: 1 }, { audience: { of: 'people', people: two } })
    const holds = ask(x.env, asking(connection.id, NAP(2_000), { userId: people[0]!.userId }), never)
    await until(async () => (await running()) === 1)
    const turns = Object.create(other.env.turns) as typeof other.env.turns
    turns.take = async (...of) => {
      const turn = await other.env.turns.take(...of)
      // the word that goes to every copy got lost: only the database knows it
      await x.w.t.admin`delete from data_connection_people where connection_id = ${connection.id} and user_id = ${people[1]!.userId}`
      return turn
    }
    const waits = ask({ ...other.env, turns }, asking(connection.id, MARK, { userId: people[1]!.userId }), never)
    const { question, answer } = await waits
    expect([question.state, question.ms, answer]).toEqual(['stopped', null, null])
    expect(await marks()).toBe(0)
    expect((await holds).question.state).toBe('ok')
    await ends(connection.id)
    // somebody who may ask leaves the sign that was looked for
    expect((await ask(other.env, asking(connection.id, MARK, { userId: people[0]!.userId }), never)).question.state).toBe('ok')
    expect(await marks()).toBe(1)
  }, 60_000)
})

describe('a question that is stopped', () => {
  test(`ends in the source: ${STOPS} of ${STOPS} are gone there within two seconds, and their places are free`, async () => {
    const connection = await made({ atOnce: 6 })
    const took: number[] = []
    for (let round = 0; round < Math.ceil(STOPS / 6); round++) {
      const stops = Array.from({ length: 6 }, () => new AbortController())
      const six = stops.map(({ signal }, n) => ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(30_000), { userId: people[n]!.userId }), signal))
      await until(async () => (await running()) === 6)
      const begun = Date.now()
      for (const stop of stops) stop.abort(new Error('stopped'))
      await until(async () => (await running()) === 0, 5_000)
      took.push(Date.now() - begun)
      expect((await Promise.all(six)).map(({ question }) => [question.state, question.reason])).toEqual(Array.from({ length: 6 }, () => ['stopped', 'stopped']))
      await until(async () => (await linesAt(connection.id)).length === 0, 5_000)
    }
    console.log(`${took.length * 6} stopped questions: gone in the source after at most ${Math.max(...took)} ms`)
    expect(Math.max(...took)).toBeLessThan(2_000)
  }, 30_000 + STOPS * 2_000)

  test('keeps its place until the source says that it has ended it, and the next one waits for that', async () => {
    const connection = await made({ atOnce: 1 })
    const wants = (n: number) => ({ orgId: x.A, connectionId: connection.id, id: Bun.randomUUIDv7(), userId: people[n]!.userId, isProgram: false, limitMs: 60_000, waitMs: 30_000 })
    const first = await x.env.turns.take(wants(0), never)
    const source = Promise.withResolvers<boolean>()
    first.stops(source.promise)
    first.give(null)
    let isNext = false
    const next = other.env.turns.take(wants(1), never).then((turn) => { isNext = true; return turn })
    await Bun.sleep(1_500)
    expect([isNext, (await linesAt(connection.id)).map(({ has }) => has)]).toEqual([false, [true, false]])
    source.resolve(true)
    const turn = await next
    expect(turn.hasWaited).toBe(true)
    turn.give(null)
    await ends(connection.id)
  }, 60_000)

  test('nobody waits long behind one whose copy of the platform is gone', async () => {
    const connection = await made({ atOnce: 1 })
    // it stood first in the line when its program was killed
    await x.w.t.admin`
      insert into data_turns (org_id, id, connection_id, user_id, is_program, asked_at, seen_at, limit_ms)
      values (${x.A}, ${Bun.randomUUIDv7()}, ${connection.id}, ${people[0]!.userId}, false, clock_timestamp() - interval '1 minute', clock_timestamp(), 60000)`
    const begun = Date.now()
    const { question } = await ask(x.env, asking(connection.id, NAP(50), { userId: people[1]!.userId }), never)
    const took = Date.now() - begun
    expect(question.state).toBe('ok')
    // it was waited for, because nobody can tell at once that a program is dead, and not for the whole time that a person waits
    expect([took > 5_000, took < 20_000, took]).toEqual([true, true, took])
    await ends(connection.id)
  }, 60_000)

  test('one that waits leaves the line at once, and the source never hears of it', async () => {
    const connection = await made({ atOnce: 1 })
    const holds = ask(x.env, asking(connection.id, NAP(2_000), { userId: people[0]!.userId }), never)
    await until(async () => (await running()) === 1)
    const stop = new AbortController()
    const waits = ask(x.env, asking(connection.id, NAP(50), { userId: people[1]!.userId }), stop.signal)
    await until(async () => (await linesAt(connection.id)).length === 2)
    const begun = Date.now()
    stop.abort(new Error('stopped'))
    const { question } = await waits
    expect([question.state, question.ms]).toEqual(['stopped', null])
    expect(Date.now() - begun).toBeLessThan(1_000)
    await until(async () => (await linesAt(connection.id)).length === 1, 2_000)
    await holds
    await ends(connection.id)
  }, 60_000)
})

describe('people and programs', () => {
  test('200 programs that are due wait behind people: 95 of 100 people have their place within three seconds', async () => {
    const connection = await made({ atOnce: 4 })
    const stop = new AbortController()
    const programs = Array.from({ length: 200 }, (_, n) => ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(400), { userId: people[n % 10]!.userId, isProgram: true, waitsForPlaceMs: 600_000 }), stop.signal))
    await until(async () => (await running()) === 3)
    const waited: number[] = []
    for (let n = 0; n < 40; n++) {
      const begun = Date.now()
      const { question } = await ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(50), { userId: people[12 + (n % 8)]!.userId }), never)
      expect(question.state).toBe('ok')
      waited.push(Date.now() - begun)
    }
    console.log(`40 questions of people while 200 programs wait: ${p95(waited)} ms for 95 of 100, ${Math.max(...waited)} ms at most, with the 50 ms of the question`)
    expect(p95(waited)).toBeLessThan(3_000)
    stop.abort(new Error('enough'))
    await Promise.all(programs)
    await ends(connection.id)
  }, 120_000)

  test('hours for people alone: a program hears when they are over, and is not asked; a person is answered', async () => {
    // the clock of the world stands on a day that is in all seven
    const connection = await made({ peopleOnly: { days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '23:59', timeZone: 'UTC' } })
    x.w.clock.now = Date.parse(`${new Date(x.w.clock.now).toISOString().slice(0, 10)}T12:00:00Z`)
    const own = asking(connection.id, NAP(50), { isProgram: true })
    const { question } = await ask(x.env, own, never)
    expect([question.state, question.reason]).toEqual(['over_limit', 'people_only'])
    expect(question.message).toContain('Programs can ask it from 23:59 UTC on.')
    expect(await questionOf(own.questionId)).toMatchObject({ isProgram: true, ms: null })
    expect((await ask(x.env, asking(connection.id, NAP(50)), never)).question.state).toBe('ok')
  }, 30_000)

  test('an hour that is used up: everybody hears when there is room again, and programs stop before people do', async () => {
    const connection = await made({ hourMinutes: 1 })
    const minute = Math.floor(Date.now() / 60_000)
    const used = (ms: number) => x.w.t.admin`insert into data_source_load (org_id, connection_id, work) values (${x.A}, ${connection.id}, ${{ [minute]: ms }}::jsonb) on conflict (org_id, connection_id) do update set work = excluded.work`
    await used(46_000)
    const state = async (isProgram: boolean) => { const { question } = await ask(x.env, asking(connection.id, NAP(50), { isProgram }), never); return [question.state, question.reason] }
    expect([await state(true), await state(false)]).toEqual([['over_limit', 'hour'], ['ok', null]])
    // the work of the question before is written after its answer, and would go over what is written here
    await ends(connection.id)
    await used(61_000)
    expect(await state(false)).toEqual(['over_limit', 'hour'])
    expect((await x.get(connection.id)).load).toMatchObject({ hourMinutes: 1 })
  }, 30_000)

  test('what a question worked counts for the hour, and what only waited does not', async () => {
    const connection = await made({ atOnce: 1 })
    await Promise.all([0, 1].map((n) => ask(x.env, asking(connection.id, NAP(2_000), { userId: people[n]!.userId }), never)))
    await ends(connection.id)
    const [{ work }] = (await x.w.t.admin`select work from data_source_load where connection_id = ${connection.id}`) as Array<{ work: Record<string, number> }>
    const all = Object.values(work).reduce((sum, ms) => sum + ms, 0)
    // the second one waited two seconds, which are not in it
    expect(all).toBeGreaterThan(4_000)
    expect(all).toBeLessThan(5_500)
  }, 30_000)
})

describe('a source that gives no answer', () => {
  /** A line to the shop that can be cut, and that counts who calls. */
  async function lineToShop() {
    const { host, port } = shop.settings() as { host: string; port: number }
    const state = { isUp: true, calls: 0, sockets: new Set<net.Socket>() }
    const server = net.createServer((near) => {
      state.calls++
      if (!state.isUp) return near.destroy()
      const far = net.connect(port, host)
      for (const one of [near, far]) { state.sockets.add(one); one.on('error', () => undefined); one.on('close', () => { state.sockets.delete(one); near.destroy(); far.destroy() }) }
      near.pipe(far)
      far.pipe(near)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { state, port: (server.address() as net.AddressInfo).port, down: () => { state.isUp = false; for (const one of state.sockets) one.destroy() }, close: () => { server.close(); for (const one of state.sockets) one.destroy() } }
  }

  test('is tried by one in half a minute over both copies, everybody else hears it at once, and it is asked again when it is back', async () => {
    const line = await lineToShop()
    try {
      const connection = await x.connected(shop.body({ settings: { ...shop.settings(), host: '127.0.0.1', port: line.port } }), { seen: { schemas: ['sales'], tables: [] }, budget: { atOnce: 3, hourMinutes: null, peopleOnly: null } })
      expect((await ask(x.env, asking(connection.id, NAP(50)), never)).question.state).toBe('ok')
      line.down()
      const first = await ask(x.env, asking(connection.id, NAP(50)), never)
      expect([first.question.state, first.question.reason]).toEqual(['failed', 'not_reachable'])
      await until(async () => (await x.get(connection.id)).load?.away != null)
      const before = line.state.calls
      const begun = Date.now()
      const many = await Promise.all(Array.from({ length: 20 }, (_, n) => ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(50), { userId: people[n % 10]!.userId }), never)))
      expect(new Set(many.map(({ question }) => question.reason))).toEqual(new Set(['not_reachable']))
      expect(many[0]!.question.message).toMatch(/has given no answer since \d\d:\d\d UTC, so it was not asked again/)
      expect(Date.now() - begun).toBeLessThan(3_000)
      expect(line.state.calls).toBe(before)
      expect((await x.get(connection.id, x.P.editor)).load!.away).toMatchObject({ since: expect.any(String), nextAt: expect.any(String) })

      // half a minute later: one of many is the try, and the others hear that it is away
      await x.halfAMinute()
      const ten = await Promise.all(Array.from({ length: 10 }, (_, n) => ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(50), { userId: people[n]!.userId }), never)))
      expect(ten.every(({ question }) => question.reason === 'not_reachable')).toBe(true)
      expect(line.state.calls - before).toBe(1)

      line.state.isUp = true
      await x.halfAMinute()
      // it is back: whoever asks beside the try waits for what comes of it, so that a page with many numbers is there with the first click
      const beside = await Promise.all(Array.from({ length: 6 }, (_, n) => ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(400), { userId: people[n]!.userId }), never)))
      expect(beside.map(({ question }) => question.message ?? question.state)).toEqual(Array(6).fill('ok'))
      await until(async () => (await x.get(connection.id)).load?.away == null)
      const back = await Promise.all(Array.from({ length: 6 }, (_, n) => ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(50), { userId: people[n]!.userId }), never)))
      expect(back.every(({ question }) => question.state === 'ok')).toBe(true)
    } finally {
      line.close()
    }
  }, 90_000)

  test('is asked at once when somebody has given it another address or key', async () => {
    const line = await lineToShop()
    try {
      const connection = await x.connected(shop.body({ settings: { ...shop.settings(), host: '127.0.0.1', port: line.port } }), { seen: { schemas: ['sales'], tables: [] } })
      line.down()
      expect((await ask(x.env, asking(connection.id, NAP(50)), never)).question.reason).toBe('not_reachable')
      await until(async () => (await x.get(connection.id)).load?.away != null)
      const begun = Date.now()
      const moved = await x.change(connection.id, { place: { way: 'password', settings: shop.settings(), relaySystemId: null, secret: { password: PASSWORD } } })
      expect(moved.load?.away ?? null).toBeNull()
      await x.work()
      await x.change(connection.id, { seen: { schemas: ['sales'], tables: [] } })
      expect((await ask(other.env, asking(connection.id, NAP(50)), never)).question.state).toBe('ok')
      // nobody had to wait for the half minute of the address of before
      expect(Date.now() - begun).toBeLessThan(15_000)
    } finally {
      line.close()
    }
  }, 60_000)
})

describe('a source that is slower than usual', () => {
  test('gets half of the questions at once, which everybody is told, and all of them when it is as usual again', async () => {
    const connection = await made({ atOnce: 4 })
    const keep = async (count: number, ms: number, minutesAgo: number) => {
      for (let n = 0; n < count; n++) await x.w.t.admin`
        insert into data_questions (org_id, id, connection_id, connection_name, user_id, title, statement, state, tables, ms, asked_at, seen_at)
        select ${x.A}, ${Bun.randomUUIDv7()}, ${connection.id}, 'slow', ${x.P.editor.userId}, 'Before', 'select 1', 'ok', jsonb_build_array('sales.nap_50'), ${ms}, t.at, t.at from (select ${new Date(x.w.clock.now - minutesAgo * 60_000)}::timestamptz as at) t`
    }
    // it is looked at once in a minute, and the check of the connection was the first time
    const aMinuteLater = () => x.w.t.admin`update data_source_load set looked_at = looked_at - interval '2 minutes' where connection_id = ${connection.id}`
    await keep(8, 800, 3 * 24 * 60)
    await keep(6, 4_000, 2)
    await aMinuteLater()
    await ask(x.env, asking(connection.id, NAP(50)), never)
    await until(async () => (await x.get(connection.id)).load?.slow != null)
    const { slow } = (await x.get(connection.id, x.P.editor)).load!
    expect(slow).toMatchObject({ times: 5, atOnce: 2 })
    const all = Promise.all(Array.from({ length: 6 }, (_, n) => ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(400), { userId: people[n]!.userId }), never)))
    expect((await most(all)).most).toBe(2)
    // a minute later most of the last questions took as long as ever
    await keep(20, 700, 0)
    await aMinuteLater()
    await ask(x.env, asking(connection.id, NAP(50)), never)
    await until(async () => (await x.get(connection.id)).load?.slow == null)
    const again = Promise.all(Array.from({ length: 6 }, (_, n) => ask([x.env, other.env][n % 2]!, asking(connection.id, NAP(400), { userId: people[n]!.userId }), never)))
    expect((await most(again)).most).toBe(4)
  }, 60_000)
})

describe('with the switch off', () => {
  test('nothing is counted, nothing is said, and the limits are those of before', async () => {
    const connection = await made({ atOnce: 1 })
    await x.w.t.admin`delete from data_source_load where connection_id = ${connection.id}`
    await mapFlag(false)
    const shown = await x.get(connection.id)
    expect([shown.budget, shown.load]).toEqual([null, null])
    const all = Promise.all(Array.from({ length: 6 }, (_, n) => ask(x.env, asking(connection.id, NAP(400), { userId: people[n]!.userId }), never)))
    expect((await most(all)).most).toBe(6)
    expect((await all).every(({ question }) => question.state === 'ok')).toBe(true)
    expect(await x.w.t.admin`select 1 from data_turns where connection_id = ${connection.id} union all select 1 from data_source_load where connection_id = ${connection.id}`).toHaveLength(0)
    expect((await x.api.call(x.P.admin, 'GET', `${x.at(connection.id)}/costs`)).body).toMatchObject({ error: { code: 'feature_disabled' } })
    const { version } = await x.get(connection.id)
    expect((await x.api.call(x.P.admin, 'PATCH', x.at(connection.id), { expectedVersion: version, budget: { atOnce: 2, hourMinutes: null, peopleOnly: null } })).status).toBe(403)
  }, 60_000)
})

describe('what it cost', () => {
  const costs = (id: string, who: Person, query = '') => x.api.call(who, 'GET', `${x.at(id)}/costs${query}`)
  const said = async (...of: Parameters<typeof costs>): Promise<DataCosts> => (await costs(...of)).body.costs
  test('says for each day and person what was asked; somebody who only asks sees themselves', async () => {
    const connection = await made()
    await ask(x.env, asking(connection.id, NAP(400), { userId: people[0]!.userId }), never)
    await ask(x.env, asking(connection.id, NAP(50), { userId: people[1]!.userId }), never)
    await ask(x.env, asking(connection.id, NAP(50), { userId: people[1]!.userId, isProgram: true }), never)
    await ask(x.env, asking(connection.id, 'select n from sales.not_there', { userId: people[1]!.userId }), never)
    const all = await said(connection.id, x.P.admin, '?days=7')
    expect(all.days).toHaveLength(7)
    expect(all.of).toBe('everyone')
    expect(all.days.map(({ questions }) => questions)).toEqual([0, 0, 0, 0, 0, 0, 3])
    expect(all.days.at(-1)).toMatchObject({ day: new Date(x.w.clock.now).toISOString().slice(0, 10), refused: 1 })
    expect(all.days.at(-1)!.seconds).toBeGreaterThan(0.4)
    expect(all.people.map(({ is, person: who, questions }) => [is, who?.id ?? null, questions]).sort()).toEqual([['person', people[0]!.userId, 1], ['person', people[1]!.userId, 1], ['programs', null, 1]].sort())
    const own = await said(connection.id, people[0]!)
    expect(own.days).toHaveLength(30)
    expect([own.of, own.days.at(-1)!.questions, own.people.map(({ person: who }) => who?.id)]).toEqual(['me', 1, [people[0]!.userId]])
    expect(JSON.stringify(own)).not.toContain(people[1]!.userId)
  }, 30_000)

  test('is refused for a wrong range, another organisation, and a connection that is not for them', async () => {
    const connection = await made({}, { audience: { of: 'people', people: [people[0]!.userId] } })
    for (const days of ['0', String(DATA_LIMITS.questionsKeptDays + 1), '1.5', 'x', '']) expect([days, (await costs(connection.id, x.P.admin, `?days=${days}`)).status]).toEqual([days, 400])
    expect((await costs(connection.id, x.P.admin, '?days=7&more=1')).status).toBe(400)
    expect((await costs(connection.id, x.outsider)).status).toBe(404)
    expect((await costs(connection.id, people[3]!)).status).toBe(404)
    expect((await costs(Bun.randomUUIDv7(), x.P.admin)).status).toBe(404)
  }, 30_000)
})

describe('a wrong budget', () => {
  test('is refused with the name of its field, by whoever may change it, and by nobody else', async () => {
    const connection = await made()
    const { version } = await x.get(connection.id)
    const patch = (who: Person, budget: unknown) => x.api.call(who, 'PATCH', x.at(connection.id), { expectedVersion: version, budget })
    const good = { atOnce: 2, hourMinutes: null, peopleOnly: null }
    const wrong: Array<[unknown, string]> = [
      [{ ...good, atOnce: 0 }, 'atOnce'], [{ ...good, atOnce: DATA_LIMITS.atOnce + 1 }, 'atOnce'], [{ ...good, atOnce: '2' }, 'atOnce'], [{ ...good, hourMinutes: 0 }, 'hourMinutes'], [{ ...good, hourMinutes: 1.5 }, 'hourMinutes'],
      [{ atOnce: 2, hourMinutes: null }, 'peopleOnly'], [{ ...good, peopleOnly: { days: [], from: '08:00', to: '12:00', timeZone: 'UTC' } }, 'days'], [{ ...good, peopleOnly: { days: [1, 1], from: '08:00', to: '12:00', timeZone: 'UTC' } }, 'days'],
      [{ ...good, peopleOnly: { days: [1], from: '8', to: '12:00', timeZone: 'UTC' } }, 'from'], [{ ...good, peopleOnly: { days: [1], from: '08:00', to: '24:00', timeZone: 'UTC' } }, 'to'], [{ ...good, peopleOnly: { days: [1], from: '08:00', to: '12:00', timeZone: 'Mars/Base' } }, 'timeZone'],
      [{ ...good, peopleOnly: { days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '00:00', timeZone: 'UTC' } }, 'peopleOnly'], [{ ...good, more: 1 }, 'budget'], [null, 'budget'],
    ]
    for (const [budget, field] of wrong) {
      const { status, text } = await patch(x.P.admin, budget)
      expect([budget, status, text.includes(field)]).toEqual([budget, 400, true])
    }
    expect((await patch(x.P.editor, good)).status).toBe(403)
    expect((await patch(x.P.viewer, good)).status).toBe(403)
    expect((await patch(x.outsider, good)).status).toBe(404)
    expect((await x.get(connection.id)).budget).toEqual({ atOnce: 3, hourMinutes: null, peopleOnly: null })
    const { status } = await patch(x.P.admin, good)
    expect(status).toBe(200)
    expect((await patch(x.P.admin, { ...good, atOnce: 5 })).body).toMatchObject({ error: { code: 'conflict' } })
    expect((await x.audits(connection.id)).at(-1)).toMatchObject({ action: 'data.connection_updated', outcome: 'success', details: { fields: ['budget'] } })
  }, 30_000)
})
