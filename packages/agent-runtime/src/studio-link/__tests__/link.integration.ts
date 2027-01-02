/** The connection with Studio as the program holds it (STU-12), with a database and a made-up Studio, on a clock that only the test moves. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { STUDIO_LINK_LIMITS, STUDIO_LINK_VERSION, type StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { systemClock } from '../../clock/index.ts'
import { addAgentCounts, addStudioCounts, addTrouble, deleteOldAgentDays, deleteOldStudioDays, getStudioLink, getStudioReleases, getStudioRules, holdDueSign, listTroubles, putAgentSign, sha256, type Store } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock, turn } from '../../testing/manual-clock.ts'
import { leaveStudio, OrderFailed, type OrderInput, type OrderRunners, pairRuntime, StudioLink, type StudioLinkOptions, type StudioSaying } from '../index.ts'
import { newStudioKey } from '../client.ts'
import { acceptedOrder } from '../orders.ts'
import { DRAFT, MadeUpStudio } from '../testing/index.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const address = 'https://studio.example.com'
const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

let t: TestStore
let clock: ManualClock
let studio: MadeUpStudio
let programs: StudioLink[] = []
/** Transactions that are open now, so that the clock moves only when everybody waits for it. */
let busy = 0
/** What the database does instead of its work. */
let broken: Error | null = null
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  await addTestRelease(t.store, 'finance')
})
afterAll(() => t?.drop())
beforeEach(async () => {
  clock = new ManualClock('2027-01-04T08:00:00.000Z')
  studio = new MadeUpStudio(clock)
  broken = null
  await leaveStudio(t.store)
  await t.store.asAdministrator(async (tx) => {
    await deleteOldStudioDays(tx, '2100-01-01')
    await deleteOldAgentDays(tx, '2100-01-01')
  })
})
afterEach(async () => {
  const ending = Promise.all(programs.map((program) => program.stop(clock.now())))
  programs = []
  await ending
})

const counted = async <T>(work: () => Promise<T>): Promise<T> => {
  busy++
  try {
    if (broken) throw broken
    return await work()
  } finally {
    busy--
  }
}
const store = (): Store => ({ ...t.store, inArea: (area, work, name) => counted(() => t.store.inArea(area, work, name)), asAdministrator: (work, name) => counted(() => t.store.asAdministrator(work, name)) })
async function settle(): Promise<void> {
  for (let quiet = 0; quiet < 12; quiet++) {
    await turn()
    if (busy > 0) quiet = 0
  }
}
/** Lets time pass, and everything on the way happen. */
async function pass(ms: number): Promise<void> {
  const end = clock.now().getTime() + ms
  for (;;) {
    await settle()
    const next = clock.next?.getTime() ?? Number.POSITIVE_INFINITY
    const now = clock.now().getTime()
    if (next > end) return clock.advance(end - now)
    await clock.advance(next - now)
  }
}

interface Program {
  link: StudioLink
  said: StudioSaying[]
  errors: unknown[]
  events(): string[]
}
function program(change: Partial<StudioLinkOptions> = {}, teller = { isTaken: true }): Program {
  const said: StudioSaying[] = []
  const errors: unknown[] = []
  const link = new StudioLink({
    store: store(), clock, keys, address, fetch: studio.fetch, version: '1.2.3', areas: [{ id: 'finance', forTests: false }, { id: 'sales', forTests: true }], takes: ['releases', 'try'], agentsOf: async () => [],
    health: async () => ({ ready: true, parts: [] }), say: (one) => said.push(one), onError: (err) => errors.push(err), ...change,
  })
  programs.push(link)
  link.start(teller)
  return { link, said, errors, events: () => said.map(({ event }) => event) }
}
let codes = 0
/** With a code of its own each time. */
async function pair() {
  const code = `${String(1000 + ++codes)}-BBBB-CCCC-DDDD`
  studio.codes.set(code, 'Acme GmbH')
  return pairRuntime({ store: t.store, clock, keys, fetch: studio.fetch, address }, { code, version: '1.2.3', by: 'sam' })
}
const link = () => t.store.asAdministrator(getStudioLink)
/** By the clock of the database: the one of the test is years away. */
const heardJustNow = async () => Math.abs((await t.store.time()).getTime() - ((await link())?.heardAt?.getTime() ?? 0)) < 5 * SECOND
const order = (area = 'sales'): StudioLinkOrder => ({ do: 'try', id: crypto.randomUUID(), link: 1, area, start: { workflow: 'refund' }, input: { order: 4711 } })
const count = (at: string, packageName = 'refunds') => t.store.inArea('finance', (tx) => addStudioCounts(tx, [{ at: new Date(at), package: packageName, started: 1, ended: 'done', costUsd: '0.5' }]))
const troubles = async (area: string) => (await t.store.inArea(area, (tx) => listTroubles(tx, { limit: 100 }))).filter(({ code }) => code.startsWith('studio.'))
/** A part that runs orders, and holds each of them until the test ends it. */
function runner() {
  const inputs: OrderInput<'try'>[] = []
  const ends = new Map<string, (result: Record<string, unknown> | Error) => void>()
  const runners: OrderRunners = {
    try: (input) => {
      inputs.push(input)
      return new Promise((resolve, reject) => {
        ends.set(input.order.id, (result) => (result instanceof Error ? reject(result) : resolve(result)))
        for (const signal of [input.stopped, input.leaving]) signal.addEventListener('abort', () => reject(signal.reason))
      })
    },
  }
  return { inputs, runners, end: (id: string, result: Record<string, unknown> | Error) => ends.get(id)!(result) }
}

test('without a pairing it calls nobody. Within seconds of one it asks, first shortly and then with an open question, and says what it is', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId: 'finance-refunds-1.0.0' })
  await t.store.inArea('sales', (tx) => addTrouble(tx, { code: 'connector.failed', about: { connector: 'Mail of Mia Chen' }, message: 'The mailbox mia.chen@example.com is full.', at: clock.now() }))
  const one = program({ health: async () => ({ ready: false, parts: ['engine', 'A part of Mia Chen'] }) })
  await pass(HOUR)
  expect(studio.seen).toEqual([])
  expect((await pair()).kind).toBe('paired')
  await pass(5 * SECOND)
  expect(one.said).toEqual([{ event: 'studio_connected', runtime: (await link())!.runtimeId }])
  expect(studio.asked.map(({ wait }) => wait)).toEqual([false, true])
  expect(studio.open).toBe(1)
  expect(studio.asked[1]).toEqual({
    link: STUDIO_LINK_VERSION, version: '1.2.3', takes: ['releases'], health: { ready: false, parts: ['engine'], troubles: [{ code: 'connector.failed', count: 1 }] },
    areas: [{ id: 'finance', isTest: false, open: 1, active: [] }, { id: 'sales', isTest: true, open: 0, active: [] }],
    releases: null, clockBehindMs: 0, busy: [], waiting: [], free: 16, heard: [], wait: true,
  })
  expect(await heardJustNow()).toBe(true)
  // about one question in 25 seconds, and no more
  studio.asked.length = 0
  await pass(10 * MINUTE)
  expect(studio.asked.length).toBe(24)
  expect(JSON.stringify(studio.seen)).not.toMatch(/Mia|mia\.chen/)
  expect(one.errors).toEqual([])
  expect(runId).toBeString()
})

test('a day without Studio: nothing fails, it is said once an hour, few requests go out, and afterwards all numbers are there', async () => {
  await pair()
  const one = program()
  await pass(MINUTE)
  await count('2027-01-04T09:00:00Z')
  studio.does = 'away'
  studio.seen.length = 0
  for (const hour of ['12', '20']) await count(`2027-01-04T${hour}:00:00Z`)
  await pass(12 * HOUR)
  await count('2027-01-05T06:00:00Z', 'invoices')
  await pass(12 * HOUR)
  expect(one.events().filter((event) => event === 'studio_away')).toHaveLength(24)
  expect(one.said.find(({ event }) => event === 'studio_away')).toEqual({ event: 'studio_away', code: 'connection', awaySeconds: 0, request: expect.any(String) })
  // one a minute for the question, and one a minute for the numbers
  expect(studio.seen.length).toBeLessThan(2 * 24 * 60 + 20)
  expect(studio.days.size).toBe(0)
  studio.does = 'work'
  await pass(6 * MINUTE)
  expect(one.said.at(-1)).toEqual({ event: 'studio_back', awaySeconds: expect.any(Number) })
  expect([...studio.days.values()]).toEqual([
    { day: '2027-01-04', area: 'finance', package: 'refunds', started: 3, done: 3, failed: 0, canceled: 0, overdue: 0, costUsd: '1.5', quality: { judged: 0, sum: '0' } },
    { day: '2027-01-05', area: 'finance', package: 'invoices', started: 1, done: 1, failed: 0, canceled: 0, overdue: 0, costUsd: '0.5', quality: { judged: 0, sum: '0' } },
  ])
  expect(one.errors).toEqual([])
  expect(await troubles('finance')).toEqual([])
  // and they are not told again
  studio.seen.length = 0
  await pass(HOUR)
  expect(studio.seen.filter(({ url }) => url.endsWith('/numbers'))).toEqual([])
}, 60_000)

test('more lines than one request takes go in several; of two programs only the one that counts tells; a new day is told within five minutes', async () => {
  await pair()
  program({}, { isTaken: false })
  for (let i = 0; i < 3; i++) await t.store.inArea('finance', (tx) => addStudioCounts(tx, Array.from({ length: 800 }, (_, n) => ({ at: clock.now(), package: `p${i}-${n}`, started: 1, ended: null, costUsd: '0' }))))
  await pass(10 * MINUTE)
  expect(studio.days.size).toBe(0)
  program()
  await pass(SECOND)
  expect(studio.seen.filter(({ url }) => url.endsWith('/numbers')).map(({ body }) => (JSON.parse(body) as { days: unknown[] }).days.length)).toEqual([1000, 1000, 400])
  expect(studio.days.size).toBe(2400)
  await count('2027-01-04T09:00:00Z')
  await pass(5 * MINUTE)
  expect(studio.days.get('2027-01-04 finance refunds')).toMatchObject({ started: 1 })
})

test('Studio has no room for more lines of a day: the log says it once an hour, they are not sent again and again, and other days arrive', async () => {
  await pair()
  studio.linesOfDay = 2
  for (const name of ['a', 'b', 'c', 'd']) await count('2027-01-04T06:00:00Z', name)
  const one = program()
  await pass(MINUTE)
  expect([...studio.days.keys()]).toEqual(['2027-01-04 finance a', '2027-01-04 finance b'])
  expect(one.said.filter(({ event }) => event === 'studio_numbers_left_out')).toEqual([{ event: 'studio_numbers_left_out', lines: 2, mostOfDay: STUDIO_LINK_LIMITS.linesOfDay }])
  studio.seen.length = 0
  await pass(30 * MINUTE)
  expect(studio.seen.filter(({ url }) => url.endsWith('/numbers'))).toEqual([])
  // the day goes on, and another one begins
  for (const name of ['a', 'c']) await count('2027-01-04T07:00:00Z', name)
  await count('2027-01-05T07:00:00Z', 'c')
  await pass(6 * MINUTE)
  expect(studio.days.get('2027-01-04 finance a')).toMatchObject({ started: 2 })
  expect([...studio.days.keys()].at(-1)).toBe('2027-01-05 finance c')
  expect(one.events().filter((event) => event === 'studio_numbers_left_out')).toHaveLength(1)
  await pass(30 * MINUTE)
  await count('2027-01-04T08:00:00Z', 'd')
  await pass(6 * MINUTE)
  expect(one.events().filter((event) => event === 'studio_numbers_left_out')).toHaveLength(2)
  expect(one.errors).toEqual([])
})

test('a key that was taken back: it is said once and stands in every area, no number goes out, and a new code connects it again at once', async () => {
  await pair()
  const one = program()
  await count('2027-01-04T09:00:00Z')
  await pass(6 * MINUTE)
  const before = (await link())!
  expect(studio.days.size).toBe(1)
  // the open question ends with it
  studio.takeKeyBack(before.runtimeId)
  await pass(SECOND)
  expect(one.said.at(-1)).toEqual({ event: 'studio_refused', code: 'runtime_unknown', request: expect.any(String) })
  expect((await link())!.refused).toBe('runtime_unknown')
  for (const area of ['finance', 'sales']) expect(await troubles(area)).toMatchObject([{ code: 'studio.refused', message: expect.stringContaining('Agents work on.') }])
  const refusedAt = (await link())!.refusedAt
  studio.seen.length = 0
  await count('2027-01-05T09:00:00Z')
  await pass(HOUR)
  expect(studio.seen.length).toBeGreaterThanOrEqual(11)
  expect(studio.seen.length).toBeLessThanOrEqual(13)
  expect(studio.seen.every(({ url }) => url.endsWith('/ask'))).toBe(true)
  expect(one.events().filter((event) => event === 'studio_refused')).toHaveLength(1)
  // since when, and not when it was asked last; and a refusal is no answer
  const { refusedAt: since, heardAt } = (await link())!
  expect([since, heardAt]).toEqual([refusedAt, before.heardAt])

  studio.days.clear()
  expect((await pair()).kind).toBe('paired')
  await pass(5 * SECOND)
  expect(one.said.at(-1)).toEqual({ event: 'studio_connected', runtime: (await link())!.runtimeId })
  expect(await link()).toMatchObject({ refused: null, refusedAt: null })
  expect((await link())!.publicKey).not.toBe(before.publicKey)
  for (const area of ['finance', 'sales']) expect(await troubles(area)).toEqual([])
  // the Studio of the new pairing has none of the numbers yet
  await pass(5 * MINUTE)
  expect(studio.days.size).toBe(2)
  expect(one.errors).toEqual([])
})

test('another program was paired in its place there: the key is refused, and a new code connects it again too', async () => {
  await pair()
  const one = program()
  await pass(10 * SECOND)
  const { runtimeId } = (await link())!
  studio.keys.set(runtimeId, newStudioKey().publicKey)
  await pass(MINUTE)
  expect(one.said.at(-1)).toEqual({ event: 'studio_refused', code: 'signature_invalid', request: expect.any(String) })
  expect((await pair()).kind).toBe('paired')
  await pass(5 * SECOND)
  expect(one.said.at(-1)).toMatchObject({ event: 'studio_connected' })
})

test('paired anew while numbers are on the way: the answer to the old key says nothing about what the new Studio has', async () => {
  await pair()
  await count('2027-01-04T09:00:00Z')
  let isPairedAnew = false
  program({
    async fetch(url, init) {
      const answer = await studio.fetch(url, init)
      if (!String(url).endsWith('/numbers') || isPairedAnew) return answer
      isPairedAnew = true
      await counted(async () => {
        await leaveStudio(t.store)
        await pair()
      })
      return answer
    },
  })
  const before = (await link())!.runtimeId
  await pass(SECOND)
  const after = (await link())!.runtimeId
  expect(studio.seen.filter(({ url }) => url.endsWith('/numbers')).map(({ headers }) => headers['x-nexgile-runtime'])).toEqual([before, after])
  expect(before).not.toBe(after)
})

test('Studio is turned off there: that is no trouble of anybody here, and the Runtime is back within five minutes after it', async () => {
  await pair()
  const one = program()
  studio.does = (request) => (request.url.endsWith('/ask') ? Response.json({ error: { code: 'feature_disabled', message: 'x' } }, { status: 403 }) : null)
  const before = await troubles('finance')
  await pass(HOUR)
  expect(one.said).toEqual([{ event: 'studio_refused', code: 'studio_off', request: expect.any(String) }])
  expect(await troubles('finance')).toEqual(before)
  studio.does = 'work'
  await pass(5 * MINUTE)
  expect(one.said.at(-1)).toMatchObject({ event: 'studio_connected' })
})

test('the clock of this server is 10 minutes wrong: it works all the same, and an operator of every area reads it, once', async () => {
  await pair()
  studio.aheadMs = 10 * MINUTE
  const one = program()
  await pass(HOUR)
  expect(one.said).toEqual([{ event: 'studio_connected', runtime: expect.any(String) }, { event: 'studio_clock_wrong', behindSeconds: 600 }])
  for (const area of ['finance', 'sales']) {
    const [clockTrouble] = (await troubles(area)).filter(({ code }) => code === 'studio.clock')
    expect(clockTrouble!.message).toBe('The clock of this server is 10 minutes behind the clock of Studio. Times in the record, deadlines and schedules follow the clock of the database, which says about the same. Put both right, for example with NTP. The connection with Studio works all the same.')
  }
  expect(studio.asked.at(-1)!.clockBehindMs).toBe(10 * MINUTE)
  expect((await link())!.clockBehindMs).toBe(10 * MINUTE)
  // somebody puts it right
  studio.aheadMs = 0
  await pass(MINUTE)
  expect(studio.asked.at(-1)!.clockBehindMs).toBe(0)
  expect((await link())!.clockBehindMs).toBe(0)
  for (const area of ['finance', 'sales']) expect((await troubles(area)).map(({ code }) => code)).not.toContain('studio.clock')
  expect(one.said).toHaveLength(2)
})

test('the clock was a day ahead and is put right while Studio is away: it asks again within seconds, and not only a day later', async () => {
  await pair()
  studio.aheadMs = -24 * HOUR
  const one = program()
  await pass(MINUTE)
  expect(studio.asked.at(-1)!.clockBehindMs).toBe(-24 * HOUR)
  studio.does = 'away'
  await pass(10 * MINUTE)
  expect(one.events().at(-1)).toBe('studio_away')
  const { heardAt } = (await link())!
  // now it pauses for a minute between two questions, and somebody puts the clock right in the middle of it
  await clock.jump(new Date(clock.now().getTime() - 24 * HOUR))
  studio.aheadMs = 0
  studio.does = 'work'
  studio.asked.length = 0
  // the time of the machine: the clock stands still from here on, so only that can end the pause
  const from = performance.now()
  while (studio.asked.length === 0 && performance.now() - from < 30 * SECOND) await systemClock.waitUntil(new Date(Date.now() + 50))
  expect(studio.asked[0]).toMatchObject({ clockBehindMs: 0 })
  await settle()
  expect(one.said.at(-1)).toEqual({ event: 'studio_back', awaySeconds: 0 })
  expect((await link())!.heardAt!.getTime()).toBeGreaterThan(heardAt!.getTime())
  expect(one.errors).toEqual([])
}, 60_000)

test('an order comes at once to a question that is open, with its draft, and its result goes back', async () => {
  await pair()
  const work = runner()
  const one = program({ runners: work.runners })
  await pass(10 * SECOND)
  expect(studio.asked.at(-1)!.takes).toEqual(['releases', 'try'])
  const given = order()
  studio.order(given)
  await settle()
  expect(work.inputs).toHaveLength(1)
  expect(work.inputs[0]!.order).toEqual(given as OrderInput<'try'>['order'])
  expect(DRAFT.ok && Buffer.compare(work.inputs[0]!.archive, DRAFT.archive)).toBe(0)
  expect(studio.asked.at(-1)).toMatchObject({ busy: [given.id], free: 15 })
  // it takes longer than Studio waits for a program that is gone
  await pass(10 * MINUTE)
  expect(work.inputs).toHaveLength(1)
  work.end(given.id, { output: { amount: 40 } })
  await settle()
  expect(studio.answers.get(given.id)).toEqual([{ result: { output: { amount: 40 } } }])
  expect(one.said.slice(1)).toEqual([{ event: 'studio_order_taken', order: given.id, kind: 'try', area: 'sales' }, { event: 'studio_order_answered', order: given.id, answer: 'done' }])
  await pass(MINUTE)
  expect(studio.asked.at(-1)).toMatchObject({ busy: [], free: 16 })
  expect(one.errors).toEqual([])
})

test('a judge and answers, and the classes of a step and cases, come without a draft, so none is fetched; a Runtime that takes neither tries nor tests says no (QUA-1, FLW-6)', async () => {
  await pair()
  const given: Array<OrderInput<'judge'>> = []
  const judging: OrderRunners = {
    judge: async (input) => {
      given.push(input)
      return { model: 'made-up', cost_usd: '0', answers: [] }
    },
    classify: async (input) => ({ model: 'made-up', cost_usd: '0', cases: input.order.cases.map(({ id }) => ({ id, said: { class: 'order', score: input.archive.length === 0 ? '0.90' : '0.00' }, reason: 'So it is.' })) }),
  }
  const { said, errors, link: first } = program({ runners: { ...runner().runners, ...judging } })
  await pass(10 * SECOND)
  const wanted: StudioLinkOrder = { do: 'judge', id: crypto.randomUUID(), link: 2, area: 'sales', times: 1, judge: { id: 'tone', title: 'Tone', ready: 'tone', version: 1 }, answers: [{ id: 'letter-101', answer: 'It is done.' }] }
  // Studio has no draft for it: whoever asked for one would get 404, and nothing would be answered
  studio.order(wanted)
  await settle()
  expect(given.map(({ order: one, archive }) => [one, archive.length])).toEqual([[wanted as OrderInput<'judge'>['order'], 0]])
  expect(studio.answers.get(wanted.id)).toEqual([{ result: { model: 'made-up', cost_usd: '0', answers: [] } }])
  const marked: StudioLinkOrder = { do: 'classify', id: crypto.randomUUID(), link: 9, area: 'sales', step: { title: 'What is it about?' }, cases: [{ id: 'a', of: 'Two chairs.' }] }
  studio.order(marked)
  await settle()
  expect(studio.answers.get(marked.id)).toEqual([{ result: { model: 'made-up', cost_usd: '0', cases: [{ id: 'a', said: { class: 'order', score: '0.90' }, reason: 'So it is.' }] } }])
  expect([said.slice(1).map(({ event }) => event), errors]).toEqual([['studio_order_taken', 'studio_order_answered', 'studio_order_taken', 'studio_order_answered'], []])
  await first.stop(clock.now())
  expect(() => acceptedOrder(marked, { takes: ['releases'], areas: [{ id: 'sales', forTests: true }], runners: judging })).toThrow('do not take "classify"')
  expect(() => acceptedOrder(wanted, { takes: ['releases'], areas: [{ id: 'sales', forTests: true }], runners: judging })).toThrow('do not take "judge"')
  expect(() => acceptedOrder(wanted, { takes: ['try'], areas: [{ id: 'sales', forTests: false }], runners: judging })).toThrow('is for real work')
  expect(() => acceptedOrder(wanted, { takes: ['try'], areas: [{ id: 'sales', forTests: true }], runners: {} })).toThrow('cannot do this')
})

test('two programs ask at the same moment: each order is done once, and each program takes sixteen at most and the next as soon as one ends', async () => {
  await pair()
  const [a, b] = [runner(), runner()]
  program({ runners: a.runners })
  program({ runners: b.runners }, { isTaken: false })
  await pass(10 * SECOND)
  expect(studio.open).toBe(2)
  const given = Array.from({ length: 34 }, () => studio.order(order()))
  await settle()
  expect([a.inputs.length, b.inputs.length]).toEqual([16, 16])
  // no time passes: the program that is full had an open question, and it asks anew when it can take one more
  a.end(a.inputs[0]!.order.id, {})
  await settle()
  expect([a.inputs.length, b.inputs.length]).toEqual([17, 16])
  b.end(b.inputs[0]!.order.id, {})
  await settle()
  const done = [...a.inputs, ...b.inputs].map(({ order: { id } }) => id)
  expect(done.toSorted()).toEqual(given.toSorted())
  for (const { order: { id } } of a.inputs.slice(1)) a.end(id, {})
  for (const { order: { id } } of b.inputs.slice(1)) b.end(id, {})
  await settle()
  expect([...studio.answers.values()].map((answers) => answers.length)).toEqual(Array(34).fill(1))
})

test('the program stops while an order is at work: what ends in time is still answered, and the rest is given to the next program', async () => {
  await pair()
  const [a, b] = [runner(), runner()]
  const one = program({ runners: a.runners })
  await pass(10 * SECOND)
  const [quick, slow] = [studio.order(order()), studio.order(order())]
  await settle()
  expect(a.inputs).toHaveLength(2)
  let isStopped = false
  const stopping = one.link.stop(new Date(clock.now().getTime() + 20 * SECOND)).then(() => (isStopped = true))
  const late = studio.order(order())
  await pass(10 * SECOND)
  a.end(quick, { output: 1 })
  await settle()
  expect(studio.answers.get(quick)).toEqual([{ result: { output: 1 } }])
  expect(a.inputs[1]!.leaving.aborted).toBe(false)
  expect(isStopped).toBe(false)
  await pass(10 * SECOND)
  await stopping
  expect(a.inputs[1]!.leaving.aborted).toBe(true)
  expect(a.inputs[1]!.stopped.aborted).toBe(false)
  // it took nothing new, and it answered nothing for what it left
  expect(a.inputs).toHaveLength(2)
  expect(studio.answers.size).toBe(1)
  expect(one.errors).toEqual([])

  program({ runners: b.runners })
  await pass(2 * MINUTE)
  expect(b.inputs.map(({ order: { id } }) => id).toSorted()).toEqual([slow, late].toSorted())
  b.end(slow, { output: 2 })
  await settle()
  expect(studio.answers.get(slow)).toEqual([{ result: { output: 2 } }])
})

test('stop is quick when nothing is at work, also while Studio is away or a question is open', async () => {
  await pair()
  const later = () => new Date(clock.now().getTime() + HOUR)
  const one = program()
  await pass(10 * SECOND)
  expect(studio.open).toBe(1)
  await one.link.stop(later())
  expect(studio.open).toBe(0)
  studio.does = 'away'
  const two = program()
  await pass(10 * SECOND)
  await two.link.stop(later())
  const seen = studio.seen.length
  await pass(HOUR)
  expect(studio.seen.length).toBe(seen)
})

const last = () => {
  const { busy, waiting = [], free } = studio.asked.at(-1)!
  return { busy: busy.length, waiting: waiting.length, free }
}
const several = (count: number) => Array.from({ length: count }, () => studio.order(order()))

test('orders that wait for a person take no place: sixteen of them, and the next one begins at once (FIN-5)', async () => {
  await pair()
  const work = runner()
  const one = program({ runners: work.runners })
  await pass(10 * SECOND)
  const ids = several(17)
  await pass(30 * SECOND)
  expect(work.inputs.map(({ order: { id } }) => id)).toEqual(ids.slice(0, 16))
  expect(last()).toEqual({ busy: 16, waiting: 0, free: 0 })
  // the first one waits: no time passes, and the seventeenth is there
  work.inputs[0]!.waits(true)
  await settle()
  expect(work.inputs.map(({ order: { id } }) => id)).toEqual(ids)
  expect(last()).toEqual({ busy: 16, waiting: 1, free: 0 })
  expect(studio.asked.at(-1)!.waiting).toEqual([ids[0]!])
  for (const input of work.inputs) input.waits(true)
  await settle()
  expect(last()).toEqual({ busy: 0, waiting: 17, free: 16 })
  // hours later they are still this program's, and none was given again
  await pass(5 * HOUR)
  expect(work.inputs).toHaveLength(17)
  // what somebody says to one that waits is heard, and one that nobody waits for any more ends
  studio.say(ids[3]!, { do: 'go_on', step: 'wait' })
  await settle()
  expect(work.inputs[3]!.said.take()).toEqual([{ number: 1, what: { do: 'go_on', step: 'wait' } }])
  studio.stopOrder(ids[4]!)
  await settle()
  expect(work.inputs.map(({ stopped }) => stopped.aborted)).toEqual(ids.map((_, i) => i === 4))
  // it goes on, answers, and is gone
  work.inputs[3]!.waits(false)
  work.end(ids[3]!, { output: null })
  await pass(MINUTE)
  expect(studio.answers.get(ids[3]!)).toEqual([{ result: { output: null } }])
  expect(last()).toEqual({ busy: 0, waiting: 15, free: 16 })
  expect(one.errors).toEqual([])
})

test('more wait than Studio takes beside the others: the rest take places. All go on at once: every one stays, and none is given twice (FIN-5)', async () => {
  await pair()
  const work = runner()
  const one = program({ runners: work.runners })
  await pass(10 * SECOND)
  const ids: string[] = []
  for (let i = 0; i < 9; i++) {
    ids.push(...several(16))
    await pass(MINUTE)
    for (const input of work.inputs) input.waits(true)
    await settle()
  }
  expect(work.inputs).toHaveLength(116)
  expect(last()).toEqual({ busy: 16, waiting: 100, free: 0 })
  for (const input of work.inputs) input.waits(false)
  await pass(10 * MINUTE)
  expect(last()).toEqual({ busy: 16, waiting: 100, free: 0 })
  expect(work.inputs).toHaveLength(116)
  for (const id of ids.slice(0, 101)) work.end(id, { output: null })
  await settle()
  await pass(MINUTE)
  expect(studio.answers.size).toBe(101)
  // fifteen are left, and one more has room
  expect(last()).toEqual({ busy: 16, waiting: 0, free: 0 })
  expect(one.errors).toEqual([])
})

test('a Studio from before this counts them all, and gets no question that it cannot read; after its update there is room at once (FIN-5)', async () => {
  studio.takesWaiting = false
  await pair()
  const work = runner()
  const one = program({ runners: work.runners })
  await pass(10 * SECOND)
  const ids = several(18)
  await pass(MINUTE)
  for (const input of work.inputs) input.waits(true)
  await pass(HOUR)
  expect(work.inputs.map(({ order: { id } }) => id)).toEqual(ids.slice(0, 16))
  expect(last()).toEqual({ busy: 16, waiting: 0, free: 0 })
  studio.takesWaiting = true
  await pass(MINUTE)
  expect(work.inputs.map(({ order: { id } }) => id)).toEqual(ids)
  expect(last()).toEqual({ busy: 2, waiting: 16, free: 14 })
  // and back again: what it had stays with it, and the question has no more than the old one reads
  studio.does = 'away'
  await pass(MINUTE)
  studio.takesWaiting = false
  studio.does = 'work'
  await pass(MINUTE)
  expect(last()).toEqual({ busy: 16, waiting: 2, free: 0 })
  expect(studio.asked.at(-1)!.heard).toEqual([])
  await pass(HOUR)
  expect(work.inputs).toHaveLength(18)
  expect(one.errors).toEqual([])
})

test('nobody waits for the order any more: its work ends, and nothing is answered', async () => {
  await pair()
  const work = runner()
  const one = program({ runners: work.runners })
  await pass(10 * SECOND)
  const [stopped, other] = [studio.order(order()), studio.order(order())]
  await settle()
  studio.stopOrder(stopped)
  await settle()
  expect(work.inputs.map(({ order: { id }, stopped: signal }) => [id, signal.aborted])).toEqual([[stopped, true], [other, false]])
  expect(one.said.at(-1)).toEqual({ event: 'studio_order_stopped', order: stopped })
  await pass(MINUTE)
  expect(studio.answers.size).toBe(0)
  expect(studio.asked.at(-1)).toMatchObject({ busy: [other], free: 15 })
  expect(one.errors).toEqual([])
})

test('an answer that does not arrive goes again until Studio has it, and the work is not done twice meanwhile', async () => {
  await pair()
  const work = runner()
  const one = program({ runners: work.runners })
  await pass(10 * SECOND)
  const id = studio.order(order())
  await settle()
  studio.does = 'away'
  work.end(id, { output: 'x' })
  // the time that Studio gives the program ends in between, so Studio would give the order to somebody again
  await pass(5 * MINUTE)
  expect(studio.answers.size).toBe(0)
  studio.does = 'work'
  await pass(MINUTE)
  expect(studio.answers.get(id)).toEqual([{ result: { output: 'x' } }])
  expect(work.inputs).toHaveLength(1)
  // the key is taken back while one is at work: its answer is for nobody, and that is no error of this program
  const late = studio.order(order())
  await settle()
  studio.takeKeyBack((await link())!.runtimeId)
  await settle()
  work.end(late, {})
  await pass(MINUTE)
  expect(studio.answers.has(late)).toBe(false)
  expect(one.errors).toEqual([])
})

test('an order that comes again while it is at work is not begun again, and one whose draft is gone meanwhile is left alone', async () => {
  await pair()
  const work = runner()
  const one = program({ runners: work.runners })
  await pass(10 * SECOND)
  const [twice, gone] = [order(), order()]
  let isGiven = true
  studio.does = ({ url }) => {
    if (url.endsWith(`${gone.id}/package`)) return Response.json({ error: { code: 'not_found', message: 'x' } }, { status: 404 })
    if (url.endsWith('/package')) return new Response(new Uint8Array([1]))
    return url.endsWith('/ask') && isGiven ? Response.json({ orders: [twice, gone], stopped: [], releases: null }) : null
  }
  studio.seen.length = 0
  await pass(MINUTE)
  isGiven = false
  // a Studio that has something new without an end is asked once a second, and not as fast as the machine can
  expect(studio.seen.filter(({ url }) => url.endsWith('/ask')).length).toBeWithin(60, 100)
  expect(work.inputs.map(({ order: { id } }) => id)).toEqual([twice.id])
  expect(one.errors).toEqual([])
  expect(studio.answers.size).toBe(0)
})

test('the settings of the Runtime decide what is done, whatever Studio gives: nothing is fetched, nothing runs, and the person reads why', async () => {
  await pair()
  const work = runner()
  const one = program({ runners: work.runners })
  await pass(10 * SECOND)
  const real = studio.order(order('finance'))
  const unknown = studio.order(order('hr'))
  await settle()
  expect(studio.answers.get(real)).toEqual([{ failed: 'area_not_for_tests', message: 'The area "finance" is for real work. A draft runs only in one that the settings mark with "forTests".' }])
  expect(studio.answers.get(unknown)).toEqual([{ failed: 'area_unknown', message: 'This Runtime has no area "hr".' }])
  // a Studio that gives what nobody takes, what nobody knows, and what has no id
  const [tests, newer] = [crypto.randomUUID(), crypto.randomUUID()]
  let given = [{ do: 'tests', id: tests, link: 1, area: 'sales', tests: null, times: 1 }, { do: 'activate', id: newer, link: 9 }, { do: 'try' }, null] as unknown[]
  const answered: Record<string, unknown> = {}
  studio.does = ({ url, body }) => {
    const id = /orders\/([^/]+)\/answer$/.exec(url)?.[1]
    if (id) answered[id] = JSON.parse(body)
    if (id) return new Response(null, { status: 204 })
    if (!url.endsWith('/ask')) return null
    const orders = given
    given = []
    return orders.length === 0 ? null : Response.json({ orders, stopped: [], releases: null })
  }
  await pass(MINUTE)
  expect(answered).toEqual({
    [tests]: { failed: 'not_allowed', message: 'The settings of this Runtime do not take "tests" from Studio.' },
    [newer]: { failed: 'not_understood', message: 'This Runtime does not know what this order means. Install a newer version of it.' },
  })
  expect(work.inputs).toEqual([])
  expect(studio.seen.filter(({ url }) => url.endsWith('/package'))).toEqual([])
  expect(one.errors).toEqual([])
})

test('what goes wrong in an order: the person reads the words of the part that ran it, and of any other error only that there was one', async () => {
  await pair()
  const work = runner()
  const one = program({ runners: work.runners })
  await pass(10 * SECOND)
  const answerOf = async (result: Record<string, unknown> | Error) => {
    const id = studio.order(order())
    await settle()
    work.end(id, result)
    await settle()
    return studio.answers.get(id)?.[0]
  }
  expect(await answerOf(new OrderFailed('package_refused', 'x'.repeat(5000)))).toEqual({ failed: 'package_refused', message: 'x'.repeat(2000) })
  expect(one.errors).toEqual([])
  const secret = new Error('postgres://nexgile:secret@db/agents')
  expect(await answerOf(secret)).toEqual({ failed: 'could_not_run', message: 'The Runtime could not do it. The log of the Runtime names the order and the kind of the error.' })
  expect(one.errors).toEqual([secret])
  expect(await answerOf({ output: 'y'.repeat(STUDIO_LINK_LIMITS.resultBytes) })).toEqual({ failed: 'could_not_run', message: 'It ran, but its result has 17 MB, and at most 16 MB can be shown.' })
})

test('something on the way cuts long questions: short ones take their place, orders come within seconds, and nobody hears that Studio is away', async () => {
  await pair()
  const work = runner()
  studio.cutsAfterMs = 12 * SECOND
  const one = program({ runners: work.runners })
  await pass(5 * MINUTE)
  expect(studio.asked.slice(-10).every(({ wait }) => !wait)).toBe(true)
  studio.order(order())
  await pass(10 * SECOND)
  expect(work.inputs).toHaveLength(1)
  expect(one.events()).toEqual(['studio_connected', 'studio_order_taken'])
  // it was repaired: after a while a long one is tried again
  studio.cutsAfterMs = Number.POSITIVE_INFINITY
  await pass(10 * MINUTE)
  expect(studio.asked.at(-1)!.wait).toBe(true)
  studio.asked.length = 0
  await pass(10 * MINUTE)
  expect(studio.asked.length).toBeLessThan(26)
})

test('the list of releases is kept, and comes again only when it changed', async () => {
  await pair()
  const one = program()
  const release = { package: 'refunds', version: '1.4.0', digest: 'a'.repeat(64), file: { digest: 'b'.repeat(64), bytes: 10 }, state: 'published' as const }
  await pass(10 * SECOND)
  studio.publish([release])
  await settle()
  expect(await t.store.asAdministrator(getStudioReleases)).toEqual({ digest: studio.releases.digest, releases: [release], keys: [] })
  await pass(MINUTE)
  expect(studio.asked.at(-1)!.releases).toBe(studio.releases.digest)
  expect(one.events().filter((event) => event === 'studio_releases')).toHaveLength(1)
  studio.publish([])
  await settle()
  expect(await t.store.asAdministrator(getStudioReleases)).toMatchObject({ releases: [] })
  // one whose settings take no releases hears of none
  await one.link.stop(clock.now())
  studio.publish([release])
  program({ takes: [] })
  await pass(MINUTE)
  expect(studio.asked.at(-1)).toMatchObject({ takes: [], releases: null })
  expect(await t.store.asAdministrator(getStudioReleases)).toMatchObject({ releases: [] })
})

test('what the units say is kept, comes again only when it changed, and goes with the connection', async () => {
  await pair()
  const one = program({ takes: ['rules'] })
  const kept = () => t.store.asAdministrator((tx) => getStudioRules(tx, null))
  await pass(10 * SECOND)
  // Studio has no rules, or is older than they are
  expect(studio.asked.at(-1)).toMatchObject({ takes: ['rules'], releases: null, rules: null })
  expect(await kept()).toEqual({ digest: null, rules: null })
  const europe = { unit: 'Europe', packages: ['refunds'], models: ['small'], connections: { only: null, not: ['payroll'] }, content: [{ kind: 'email', place: 'to_model', rule: 'hide' }] }
  studio.rule([europe], [{ id: 'company', unit: null, month: '2027-01', monthUsd: '100', elsewhereUsd: '0', packages: null }])
  await settle()
  expect(await kept()).toEqual({ digest: studio.rules!.digest, rules: { sets: [europe], budgets: studio.rules!.budgets } })
  await pass(MINUTE)
  expect(studio.asked.at(-1)!.rules).toBe(studio.rules!.digest)
  expect(one.said.filter(({ event }) => event === 'studio_rules')).toEqual([{ event: 'studio_rules', sets: 1, budgets: 1, limits: 0 }])
  studio.rule([])
  await settle()
  expect(await kept()).toMatchObject({ rules: { sets: [], budgets: [] } })
  // one whose settings take no rules asks for none, and keeps none that somebody sends all the same
  await one.link.stop(clock.now())
  studio.rule([europe])
  studio.does = ({ url }) => (url.endsWith('/ask') ? Response.json({ orders: [], stopped: [], said: [], releases: null, rules: studio.rules }) : null)
  const other = program({ takes: ['releases'] })
  await pass(10 * SECOND)
  expect(studio.seen.filter(({ url }) => url.endsWith('/ask')).map(({ body }) => 'rules' in (JSON.parse(body) as object)).at(-1)).toBe(false)
  expect(await kept()).toMatchObject({ rules: { sets: [] } })
  expect([...one.errors, ...other.errors]).toEqual([])
  studio.does = 'work'
  await leaveStudio(t.store)
  expect(await kept()).toEqual({ digest: null, rules: null })
})

test('a release that was taken back is said once, again after a failure, and not anew to each program that starts', async () => {
  await pair()
  const release = (digest: string, state: 'published' | 'taken_back') => ({ package: 'refunds', version: `1.0.${digest}`, digest: digest.repeat(64), file: { digest: 'b'.repeat(64), bytes: 10 }, state })
  const said: string[][] = []
  let fails = true
  const onTakenBack = async (digests: string[]) => {
    said.push(digests)
    if (fails) throw new Error('made-up: no database')
  }
  const one = program({ onTakenBack })
  await pass(10 * SECOND)
  studio.publish([release('1', 'published'), release('2', 'taken_back')])
  await settle()
  expect([said.length, one.errors.length]).toEqual([1, 1])
  // the list was not kept, so Studio sends it again
  fails = false
  await pass(MINUTE)
  expect(said).toEqual([['2'.repeat(64)], ['2'.repeat(64)]])
  studio.publish([release('1', 'taken_back'), release('2', 'taken_back')])
  await settle()
  expect(said.at(-1)).toEqual(['1'.repeat(64)])
  await one.link.stop(clock.now())
  program({ onTakenBack })
  await pass(MINUTE)
  // it is in the list again, and is taken back once more
  studio.publish([release('1', 'published'), release('2', 'taken_back')])
  await settle()
  expect(said).toHaveLength(3)
  studio.publish([release('1', 'taken_back'), release('2', 'taken_back')])
  await settle()
  expect(said.slice(3)).toEqual([['1'.repeat(64)]])
})

test('the file of a release: its bytes are those of the list, or it did not arrive', async () => {
  const one = program()
  const bytes = new TextEncoder().encode('a release')
  const release = { package: 'refunds', version: '1.0.0', digest: 'a'.repeat(64), file: { digest: sha256(bytes), bytes: bytes.length }, state: 'published' as const }
  const codeOf = (work: Promise<unknown>) => work.then(() => 'there', (err: { name: string; code: string }) => `${err.name} ${err.code}`)
  expect(await codeOf(one.link.fileOf(release))).toBe('StudioRefused runtime_unknown')
  await pair()
  expect(await codeOf(one.link.fileOf(release))).toBe('StudioRefused not_found')
  studio.files.set(release.digest, bytes)
  expect(await one.link.fileOf(release)).toEqual(bytes)
  studio.files.set(release.digest, bytes.slice(1))
  expect(await codeOf(one.link.fileOf(release))).toBe('StudioAway file_damaged')
  studio.files.set(release.digest, new TextEncoder().encode('A release'))
  expect(await codeOf(one.link.fileOf(release))).toBe('StudioAway file_damaged')
  studio.does = 'away'
  expect(await codeOf(one.link.fileOf(release))).toBe('StudioAway connection')
})

test('the database is away, or another page answers in the place of Studio: it goes on when that is over, and follows no redirect', async () => {
  await pair()
  const one = program()
  await pass(10 * SECOND)
  broken = new Error('made-up: no database')
  await pass(10 * MINUTE)
  expect(one.errors.length).toBeGreaterThan(0)
  expect(one.errors.length).toBeLessThan(40)
  broken = null
  studio.does = 302
  await pass(HOUR)
  expect(one.said.at(-1)).toMatchObject({ event: 'studio_away', code: 'http_302' })
  expect(studio.seen.every(({ url }) => url.startsWith(address))).toBe(true)
  // its own log has the request under the same number
  studio.does = 500
  await pass(HOUR)
  const said = one.said.at(-1)!
  expect(said).toMatchObject({ event: 'studio_away', code: 'http_500' })
  expect(studio.seen.map(({ headers }) => headers['x-request-id'])).toContain((said as { request: string }).request)
  studio.does = () => new Response('<html>Please sign in to the network</html>')
  await pass(HOUR)
  expect(one.said.at(-1)).toMatchObject({ event: 'studio_away', code: 'not_studio' })
  studio.does = 'work'
  await pass(2 * MINUTE)
  expect(one.said.at(-1)).toMatchObject({ event: 'studio_back' })
})

test('a Runtime belongs to one organisation: a second code is refused and stays good, and after `leave` the program calls nobody', async () => {
  const [first, second] = [await pair(), await pair()]
  expect(first).toMatchObject({ kind: 'paired', link: { organization: 'Acme GmbH', name: 'Plant Nürnberg' } })
  expect(second).toMatchObject({ kind: 'there_is_one', link: { organization: 'Acme GmbH' } })
  expect(studio.codes.size).toBe(2)
  const row = (await link())!
  // the private key lies there encrypted: 32 bytes of it, and what the encryption adds
  expect(row.privateKey.length).toBeGreaterThan(43)
  const one = program()
  await pass(10 * SECOND)
  await leaveStudio(t.store)
  await pass(MINUTE)
  const seen = studio.seen.length
  await pass(HOUR)
  expect(studio.seen.length).toBe(seen)
  expect(one.errors).toEqual([])
  expect(await leaveStudio(t.store)).toBeNull()
  // two people type a code at the same moment: one of them is told that there is a connection already
  expect((await Promise.all([pair(), pair()])).map(({ kind }) => kind).toSorted()).toEqual(['paired', 'there_is_one'])
  // with another key in the settings, the key of the connection cannot be read: nothing goes out, and the log says it
  const { link: other, errors, said } = program({ keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(8)]]) } })
  await pass(MINUTE)
  expect(errors[0]).toMatchObject({ name: 'SecretUnreadable' })
  expect(said).toEqual([])
  await other.stop(clock.now())
})

// ---------------------------------------------------------------------------------------------------------------------
// Agents

const agentRequests = () => studio.seen.filter(({ url }) => url.endsWith('/agents')).map(({ body }) => JSON.parse(body) as { days: unknown[]; areas: Array<{ id: string; agents: unknown[] }> })
const call = (at: string, agent = 'reader') => t.store.inArea('finance', (tx) => addAgentCounts(tx, { calls: [{ at: new Date(at), package: 'refunds', agent, costUsd: '0.25' }], ends: [] }))

test('what each agent did and whether it answers is told when it changes, and all of it again after some hours', async () => {
  await pair()
  let active = [{ package: 'refunds', agent: 'reader' }, { package: 'refunds', agent: 'writer' }]
  await call('2027-01-04T07:30:00Z')
  const one = program({ agentsOf: async (area) => (area === 'finance' ? active : []) })
  await pass(MINUTE)
  expect(agentRequests()).toHaveLength(2)
  expect([...studio.agentDays.values()]).toEqual([{ day: '2027-01-04', area: 'finance', package: 'refunds', agent: 'reader', runs: 0, failed: 0, costUsd: '0.25', quality: { judged: 0, sum: '0' } }])
  const reader = { package: 'refunds', agent: 'reader', lastUsedAt: '2027-01-04T07:30:00.000Z', asked: null, problem: null }
  const writer = { package: 'refunds', agent: 'writer', lastUsedAt: null, asked: null, problem: null }
  expect([...studio.agents]).toEqual([['finance', [reader, writer]], ['sales', []]])

  // nothing is new: nothing goes out
  studio.seen.length = 0
  await pass(HOUR)
  expect(agentRequests()).toEqual([])
  const at = clock.now()
  await t.store.inArea('finance', async (tx) => {
    await holdDueSign(tx, { package: 'refunds', agent: 'writer', now: at })
    await putAgentSign(tx, { package: 'refunds', agent: 'writer' }, { at, answers: false, tookMs: 12, problem: 'not_allowed' })
  })
  await pass(5 * MINUTE)
  // only the area in which something has changed
  expect(agentRequests()).toEqual([{ days: [], areas: [{ id: 'finance', agents: [reader, { ...writer, problem: 'not_allowed', asked: { at: at.toISOString(), answers: false, since: at.toISOString(), tookMs: 12 } }] }] }])
  // an agent that the active release does not have any more
  active = active.slice(1)
  await pass(5 * MINUTE)
  expect(studio.agents.get('finance')).toMatchObject([{ agent: 'writer' }])

  // a Studio that came back from a backup of yesterday
  studio.agents.clear()
  await pass(7 * HOUR)
  expect([...studio.agents.keys()].sort()).toEqual(['finance', 'sales'])
  expect(one.errors).toEqual([])
}, 60_000)

test('how people reach an agent is told as the program knows it, again when it changes, and left out by one that does not know it', async () => {
  await pair()
  const told = () => studio.agents.get('finance') as Array<{ agent: string; doors?: string[] }>
  let doors: Array<'channel' | 'public'> = ['channel']
  const agentsOf = async (area: string) => (area === 'finance' ? [{ package: 'refunds', agent: 'reader', doors }, { package: 'refunds', agent: 'writer' }] : [])
  const one = program({ agentsOf })
  await pass(MINUTE)
  expect(told().map(({ agent, ...more }) => [agent, more.doors, 'doors' in more])).toEqual([['reader', ['channel'], true], ['writer', undefined, false]])
  doors = []
  await pass(5 * MINUTE)
  expect(told()[0]!.doors).toEqual([])
  expect(one.errors).toEqual([])
}, 60_000)

test('how many low marks wait for a look is told of an area whose work Studio may look at, and only of runs that a look would read', async () => {
  await pair()
  const owner = new SQL(t.ownerUrl, { max: 1 })
  const low = async ({ agent = 'reader', isTest = false } = {}) => {
    const run = await addTestRun(t.store, 'finance', { releaseId: 'finance-refunds-1.0.0', at: clock.now() })
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`update runs set state = 'done', ended_at = started_at, is_test = ${isTest} where id = ${run}`
      await sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, chosen_at, ended_at)
        values ('finance', ${run}, ${agent}, 'refunds', ${clock.now()}::timestamptz::date, '1.0.0', 'sample', ${run}, 'judged', 1, true, ${clock.now()}, ${clock.now()})`
    })
  }
  await low()
  await low({ isTest: true })
  await low({ agent: 'writer' })
  const told = () => (studio.agents.get('finance') as Array<{ agent: string; lowWaiting?: number }>).map(({ agent, lowWaiting }) => [agent, lowWaiting])
  const agentsOf = async (area: string) => (area === 'finance' ? [{ package: 'refunds', agent: 'reader' }, { package: 'refunds', agent: 'writer' }, { package: 'refunds', agent: 'third' }] : [])
  const looksInto = [{ id: 'finance', forTests: false }, { id: 'sales', forTests: false }, { id: 'try', forTests: true, improves: ['finance'] }]
  const one = program({ agentsOf, areas: looksInto })
  await pass(MINUTE)
  expect(told()).toEqual([['reader', 1], ['writer', 1], ['third', 0]])
  await low()
  await pass(5 * MINUTE)
  expect(told()).toEqual([['reader', 2], ['writer', 1], ['third', 0]])
  expect(one.errors).toEqual([])
  await one.link.stop(clock.now())
  // nobody has allowed it, or an administrator keeps the marks back: nothing of them goes out
  for (const more of [{ agentsOf }, { agentsOf, areas: looksInto, keepsBack: ['quality'] as const }]) {
    studio.agents.clear()
    const other = program(more)
    await pass(MINUTE)
    expect(told()).toEqual([['reader', undefined], ['writer', undefined], ['third', undefined]])
    await other.link.stop(clock.now())
  }
  await owner.close()
}, 60_000)

test('a Studio that is older than the message about agents hears nothing of them, is asked again after an hour, and gets the numbers of all days then', async () => {
  await pair()
  studio.knowsAgents = false
  await count('2027-01-04T07:30:00Z')
  await call('2027-01-04T07:30:00Z')
  const one = program({ agentsOf: async () => [{ package: 'refunds', agent: 'reader' }] })
  await pass(3 * HOUR)
  expect(agentRequests().length).toBeGreaterThanOrEqual(3)
  expect(agentRequests().length).toBeLessThanOrEqual(4)
  // the rest works as before
  expect([studio.days.size, studio.agentDays.size, one.errors, one.events()]).toEqual([1, 0, [], ['studio_connected']])
  studio.knowsAgents = true
  await pass(66 * MINUTE)
  expect([studio.agentDays.size, studio.agents.size]).toEqual([1, 2])
}, 60_000)

test('the agents of many areas go in as few requests as have room for them, and a new pairing hears of all of them', async () => {
  await pair()
  const agents = (count: number) => Array.from({ length: count }, (_, n) => ({ package: 'refunds', agent: `a-${n}` }))
  const sizes: Record<string, number> = { finance: STUDIO_LINK_LIMITS.agents + 50, sales: 5 }
  const one = program({ agentsOf: async (area) => agents(sizes[area]!) })
  await pass(MINUTE)
  // more than the message has room for are left out, and the area is told all the same
  expect(agentRequests().map(({ areas }) => areas.map(({ id, agents: list }) => [id, list.length]))).toEqual([[['finance', STUDIO_LINK_LIMITS.agents]], [['sales', 5]]])
  sizes.finance = 7
  await pass(5 * MINUTE)
  studio.takeKeyBack((await link())!.runtimeId)
  studio.agents.clear()
  studio.seen.length = 0
  await pass(SECOND)
  expect((await pair()).kind).toBe('paired')
  await pass(6 * MINUTE)
  expect(agentRequests().map(({ areas }) => areas.map(({ id, agents: list }) => [id, list.length]))).toEqual([[['finance', 7], ['sales', 5]]])
  expect(one.errors).toEqual([])
}, 60_000)
