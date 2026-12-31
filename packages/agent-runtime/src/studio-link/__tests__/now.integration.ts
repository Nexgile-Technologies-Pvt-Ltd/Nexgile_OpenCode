/** What a Runtime tells of its areas beside the numbers of each day, and what its settings keep back (OBS-5), with a database and a made-up Studio on a clock that only the test moves. */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { LAW_SETS, PROOFS, SIGN_IN } from '@nexgile/agent-spec/content-rules'
import { StudioLinkAgents, StudioLinkNow, StudioLinkNumbers, type StudioLinkAreaBudget, type StudioLinkNumber } from '@nexgile/agent-spec/studio-link'
import { addAgentCounts, addStudioCounts, addStudioScore, deleteOldAgentDays, deleteOldStudioDays, putReceivers, type Store } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock, turn } from '../../testing/manual-clock.ts'
import { leaveStudio, pairRuntime, StudioLink, type StudioLinkOptions, type StudioSaying } from '../index.ts'
import { MadeUpStudio } from '../testing/index.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const address = 'https://studio.example.com'
const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
const DAY = '2027-01-04'
const LATER = new Date('2027-02-01T00:00:00Z')

let t: TestStore
let owner: SQL
let clock: ManualClock
let studio: MadeUpStudio
let programs: StudioLink[] = []
let busy = 0
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  await addTestRelease(t.store, 'finance')
})
afterAll(async () => {
  await owner?.end()
  await t?.drop()
})
beforeEach(async () => {
  clock = new ManualClock(`${DAY}T08:00:00.000Z`)
  studio = new MadeUpStudio(clock)
  await leaveStudio(t.store)
  await t.store.asAdministrator(async (tx) => {
    await deleteOldStudioDays(tx, '2100-01-01')
    await deleteOldAgentDays(tx, '2100-01-01')
  })
  await owner`delete from questions`
})
const stopAll = async () => {
  const ending = Promise.all(programs.map((program) => program.stop(clock.now())))
  programs = []
  await ending
}
afterEach(stopAll)

const counted = async <T>(work: () => Promise<T>): Promise<T> => {
  busy++
  try {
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
function program(keepsBack: readonly StudioLinkNumber[] = [], change: Partial<StudioLinkOptions> = {}) {
  const [said, errors]: [StudioSaying[], unknown[]] = [[], []]
  const link = new StudioLink({
    store: store(), clock, keys, address, fetch: studio.fetch, version: '1.2.3', areas: [{ id: 'finance', forTests: false }, { id: 'sales', forTests: true }], takes: ['releases'], agentsOf: async () => [{ package: 'refunds', agent: 'reader' }],
    health: async () => ({ ready: true, parts: [] }), say: (one) => said.push(one), onError: (err) => errors.push(err), keepsBack, ...change,
  })
  programs.push(link)
  link.start({ isTaken: true })
  return { link, errors, events: () => said.map(({ event }) => event) }
}
let codes = 0
async function pair() {
  const code = `${String(1000 + ++codes)}-CCCC-DDDD-EEEE`
  studio.codes.set(code, 'Acme GmbH')
  return pairRuntime({ store: t.store, clock, keys, fetch: studio.fetch, address }, { code, version: '1.2.3', by: 'sam' })
}
const count = (ended: 'done' | 'failed' = 'done', costUsd = '0.5') => t.store.inArea('finance', (tx) => addStudioCounts(tx, [{ at: new Date(`${DAY}T07:30:00Z`), package: 'refunds', started: 1, ended, costUsd }]))
const requests = (path: string) => studio.seen.filter(({ url }) => url.endsWith(path)).map(({ body }) => JSON.parse(body))
const now = () => [...studio.areasNow.values()][0]
const day = () => studio.days.get(`${DAY} finance refunds`)
const LINE = { day: DAY, area: 'finance', package: 'refunds', started: 0, done: 0, failed: 0, canceled: 0, overdue: 0, costUsd: '0' }
const budget: StudioLinkAreaBudget = { per: 'month', from: '2027-01-01', to: '2027-01-31', usedUsd: '12.5', mostUsd: '100' }

test('it tells what waits in each area and its budget, again only when one of them changed, and after some hours', async () => {
  await pair()
  const [open, forTests] = [await addTestRun(t.store, 'finance'), await addTestRun(t.store, 'finance')]
  await owner`update runs set is_test = true where area_id = 'finance' and id = ${forTests}`
  const ask = (run: string, key: string, at: string, over: Date | null = null) => owner`
    insert into questions (area_id, id, run_id, request_key, request, role, state, created_at, next_at, ended_at, ends_at)
    values ('finance', ${`${run} ${key}`}, ${run}, ${key}, '{}', 'clerk', ${over ? 'withdrawn' : 'open'}, ${new Date(`${DAY}T${at}Z`)}, ${over ? null : LATER}, ${over}, ${LATER})`
  // two of one run count once, one that was taken back and one of a run for tests do not
  for (const [run, key, at, over] of [[open, 'a', '06:00:00'], [open, 'b', '05:00:00'], [open, 'c', '01:00:00', LATER], [forTests, 'a', '02:00:00']] as const) await ask(run, key, at, over)
  let used = '12.5'
  const one = program([], { budgetOf: async (area) => (area === 'finance' ? { ...budget, usedUsd: used } : null) })
  await pass(MINUTE)
  expect(now()).toMatchObject({ keepsBack: [], areas: [{ id: 'finance', waiting: { runs: 1, since: `${DAY}T05:00:00.000Z` }, budget }, { id: 'sales', waiting: { runs: 0, since: null }, budget: null }] })
  const first = requests('/now').length
  await pass(HOUR)
  expect(requests('/now')).toHaveLength(first)
  used = '13'
  await pass(5 * MINUTE)
  expect(requests('/now')).toHaveLength(first + 1)
  expect(now()!.areas[0]!.budget!.usedUsd).toBe('13')
  // a Studio that came back from a backup
  studio.areasNow.clear()
  await pass(7 * HOUR)
  expect(now()!.areas).toHaveLength(2)
  for (const body of requests('/now')) expect(StudioLinkNow.safeParse(body).success).toBe(true)
  expect(one.errors).toEqual([])
}, 60_000)

test('a Runtime that is paired while it works tells its numbers within seconds, and not minutes later', async () => {
  const { errors } = program()
  await pass(7 * MINUTE)
  expect(studio.seen).toEqual([])
  await count()
  await pair()
  await pass(6_000)
  expect(requests('/now')).toHaveLength(1)
  expect(day()).toMatchObject({ started: 1, done: 1 })
  expect(errors).toEqual([])
})

test('what judges said stands with the day; what is kept back is marked, and the number is not there', async () => {
  await pair()
  // a program that tells Studio nothing keeps no scores for it
  await t.store.asAdministrator((tx) => putReceivers(tx, ['studio'], clock.now()))
  await count('failed')
  await count('done')
  await t.store.inArea('finance', async (tx) => {
    await addStudioScore(tx, { day: DAY, package: 'refunds', agent: 'clerk', score: '4' })
    await addStudioScore(tx, { day: DAY, package: 'refunds', agent: 'clerk', score: '2.5' })
  })
  const marks = () => requests('/agents').flatMap((body) => StudioLinkAgents.parse(body).days).at(-1)
  program()
  await pass(MINUTE)
  expect(day()).toEqual({ ...LINE, started: 2, done: 1, failed: 1, costUsd: '1', quality: { judged: 2, sum: '6.5' } })
  // of each agent too, also when Studio hears of its marks before its runs
  const CLERK = { day: DAY, area: 'finance', package: 'refunds', agent: 'clerk', runs: 0, failed: 0, costUsd: '0', quality: { judged: 2, sum: '6.5' } }
  expect(marks()).toEqual(CLERK)

  const expected = {
    runs: { started: 0, done: 0, failed: 1, costUsd: '1' }, failed: { failed: 0, started: 2, done: 1 }, cost: { costUsd: '0', started: 2 }, quality: { quality: null, started: 2 },
  }
  for (const [word, line] of Object.entries(expected)) {
    await Promise.all(programs.splice(0).map((one) => one.stop(clock.now())))
    studio.seen.length = 0
    program([word as StudioLinkNumber])
    // every day goes out again, because the settings changed: what is kept back now goes there too
    await pass(MINUTE)
    expect([word, day()]).toEqual([word, expect.objectContaining({ ...line, keptBack: [word] })])
    for (const body of requests('/numbers')) expect(StudioLinkNumbers.safeParse(body).success).toBe(true)
    // the lines of agents have no place that says what is kept back, so only the marks can miss in them
    expect([word, marks()]).toEqual([word, word === 'quality' ? { ...CLERK, quality: null } : undefined])
  }
  // and back again: nothing is kept
  await Promise.all(programs.splice(0).map((one) => one.stop(clock.now())))
  program()
  await pass(MINUTE)
  expect(marks()).toEqual(CLERK)
  expect(day()).toEqual({ ...LINE, started: 2, done: 1, failed: 1, costUsd: '1', quality: { judged: 2, sum: '6.5' } })
}, 120_000)

test('the address of the Console goes to Studio only when the settings say so, and is told at once when they change', async () => {
  await pair()
  program()
  await pass(MINUTE)
  expect(now()).not.toHaveProperty('console')
  await Promise.all(programs.splice(0).map((one) => one.stop(clock.now())))
  program([], { console: 'https://agents.example.com/console' })
  await pass(MINUTE)
  expect(now()).toMatchObject({ console: 'https://agents.example.com/console' })
  await Promise.all(programs.splice(0).map((one) => one.stop(clock.now())))
  program()
  await pass(MINUTE)
  expect(now()).not.toHaveProperty('console')
})

test('what waits, the budget and the agents kept back: none of them leaves, and nothing says how much it was', async () => {
  await pair()
  await count()
  await t.store.inArea('finance', (tx) => addAgentCounts(tx, { calls: [{ at: new Date(`${DAY}T07:30:00Z`), package: 'refunds', agent: 'reader', costUsd: '0.5' }], ends: [] }))
  const one = program(['waiting', 'budget', 'agents'], { budgetOf: async () => budget })
  await pass(7 * HOUR)
  expect(now()).toEqual({ keepsBack: ['waiting', 'budget', 'agents'], areas: [{ id: 'finance', waiting: null, budget: null }, { id: 'sales', waiting: null, budget: null }] })
  expect(requests('/agents')).toEqual([])
  expect(studio.seen.some(({ body }) => body.includes('12.5'))).toBe(false)
  expect(day()).toMatchObject({ started: 1, costUsd: '0.5' })
  expect(one.errors).toEqual([])
}, 60_000)

test('the models that judge by rules in words, with what they cost and how often they were right: each kept back by its own word, and only from an area that has such rules', async () => {
  await pair()
  const measured = { digest: 'a'.repeat(64), of: 50, right: 48, missed: 1, wrongAlarms: 1, notJudged: 0, p95Ms: 900, costUsd: '0.012', at: `${DAY}T05:00:00.000Z` }
  const judgesOf: StudioLinkOptions['judgesOf'] = async (area, { withCost }) => (area === 'finance' ? [{ role: 'judge', prices: withCost ? { input: '1', output: '5' } : null, measured: [{ ...measured, costUsd: withCost ? '0.012' : null }] }] : null)
  const told = async (...keepsBack: StudioLinkNumber[]) => {
    const one = program(keepsBack, { judgesOf })
    await pass(6 * MINUTE)
    expect(one.errors).toEqual([])
    await stopAll()
    return now()!.areas.map(({ id, judges }) => [id, judges])
  }
  expect(await told()).toEqual([['finance', [{ role: 'judge', prices: { input: '1', output: '5' }, measured: [measured] }]], ['sales', undefined]])
  expect(await told('cost')).toEqual([['finance', [{ role: 'judge', prices: null, measured: [{ ...measured, costUsd: null }] }]], ['sales', undefined]])
  expect(await told('quality')).toEqual([['finance', undefined], ['sales', undefined]])
}, 60_000)

test('what programs can use goes to Studio only with the address of this Runtime, only from an area that has it, and at once when an administrator opens something more', async () => {
  await pair()
  const open = [{ kind: 'workflow' as const, package: 'refunds', name: 'refund', address: 'refunds-refund' }]
  let asked = 0
  const programsOf: StudioLinkOptions['programsOf'] = async (area) => {
    asked++
    return area === 'finance' ? { has: ['files', 'a2a'], open: [...open] } : null
  }
  const programsNow = () => now()!.areas.map(({ id, programs }) => [id, programs])
  program([], { programsOf })
  await pass(MINUTE)
  expect([programsNow(), asked]).toEqual([[['finance', undefined], ['sales', undefined]], 0])
  await stopAll()
  const one = program([], { programsOf, console: 'https://agents.example.com' })
  await pass(MINUTE)
  expect(programsNow()).toEqual([['finance', { has: ['files', 'a2a'], open }], ['sales', undefined]])
  // somebody who has the page open in Studio waits for it, so it does not wait for the next round of five minutes
  const before = asked
  await pass(MINUTE)
  expect(asked).toBeGreaterThan(before)
  open.push({ ...open[0]!, name: 'close', address: 'refunds-close' })
  await pass(20_000)
  expect(programsNow()).toEqual([['finance', { has: ['files', 'a2a'], open }], ['sales', undefined]])
  expect(one.errors).toEqual([])
}, 60_000)

describe('what proves the rules of the ready sets for laws (SAF-8)', () => {
  /** A version of the organisation's rules with these sets, as the Runtime holds it. */
  const rulesWith = (...sets: Array<{ id: string; edition: number }>) => {
    const of = { sets }
    const contentRules = {
      now: { get held() { return { version: { number: 3, digest: 'd'.repeat(64), sets: of.sets } } }, taken: null, takes: true, isLocked: false, choice: null, offered: null },
      notHeldIn: () => [], take: async () => ({ ok: true }), offer: () => {}, onChange: () => () => {},
    } as unknown as NonNullable<StudioLinkOptions['contentRules']>
    return { of, contentRules }
  }
  const event = (type: string, at: string, details = {}) => owner`
    insert into area_events (area_id, number, type, v, actor_kind, at, details, previous_digest, digest)
    select 'finance', n, ${type}, 1, 'system', ${new Date(at)}, ${JSON.stringify(details)}::text::jsonb, case when n > 1 then repeat('0', 64) end, repeat('0', 64)
    from (select coalesce(max(number), 0) + 1 as n from area_events where area_id = 'finance') x`
  const proofsOf = (area = 'finance') => now()!.areas.find(({ id }) => id === area)!.proofs

  test('are counted for each area, once an hour, and only while a version with such a set holds', async () => {
    await pair()
    const { of, contentRules } = rulesWith()
    const one = program([], { contentRules })
    await pass(MINUTE)
    expect(proofsOf()).toBeUndefined()

    await event('role.given', '2026-11-02T09:00:00Z')
    await event('role.taken', '2026-12-24T10:00:00Z')
    await event('role.given', '2026-12-01T09:00:00Z')
    await event('records.deleted', '2026-12-02T09:00:00Z', { runs: 40 })
    await event('records.deleted', '2026-12-03T09:00:00Z', { runs: 2 })
    of.sets = [{ id: 'hipaa', edition: 1 }, { id: 'of-a-newer-studio', edition: 1 }]
    await pass(5 * MINUTE)
    expect(proofsOf()).toMatchObject({ deletedRuns: 42, keepsDays: null, list: null })
    expect(proofsOf()!.events.filter(({ type }) => type.startsWith('role.'))).toEqual([
      { type: 'role.given', count: 2, first: '2026-11-02T09:00:00.000Z', last: '2026-12-01T09:00:00.000Z' }, { type: 'role.taken', count: 1, first: '2026-12-24T10:00:00.000Z', last: '2026-12-24T10:00:00.000Z' },
    ])
    expect(proofsOf('sales')).toMatchObject({ events: [], deletedRuns: 0 })
    // what the sets do not ask for is not told
    const asked = new Set(LAW_SETS.find(({ id }) => id === 'hipaa')!.rules.flatMap(({ proof }) => proof.flatMap((word) => [...PROOFS[word]] as string[])))
    for (const { type } of proofsOf()!.events) expect(asked).toContain(type)

    // who signed in stands in no record, so it is counted beside it: only people with a role in the area
    for (const [id, area] of [['p-in', 'finance'], ['p-out', 'sales']] as const) {
      await owner`insert into people (id, issuer, subject, name, created_at, last_seen_at) values (${id}, 'x', ${id}, 'Dana Osei', ${new Date('2026-11-01T00:00:00Z')}, ${new Date('2026-12-02T00:00:00Z')})`
      await owner`insert into area_roles (area_id, person_id, role, source, given_at) values (${area}, ${id}, 'operator', 'hand', ${new Date('2026-11-01T00:00:00Z')})`
      for (const day of ['2026-12-01', '2026-12-02']) await owner`insert into sign_ins (id, person_id, token_hash, started_at, checked_at, last_seen_at, ends_at) select ${`${id}-${day}`}, ${id}, ${`${id}-${day}`}, t, t, t, t + interval '1 hour' from (select ${new Date(`${day}T08:00:00Z`)}::timestamptz as t) x`
    }
    of.sets = [{ id: 'soc2', edition: 1 }]
    await pass(5 * MINUTE)
    expect(proofsOf()!.events.find(({ type }) => type === SIGN_IN)).toEqual({ type: SIGN_IN, count: 2, first: '2026-12-01T08:00:00.000Z', last: '2026-12-02T08:00:00.000Z' })
    of.sets = [{ id: 'hipaa', edition: 1 }]
    await pass(5 * MINUTE)
    expect(proofsOf()!.events.find(({ type }) => type === SIGN_IN)).toBeUndefined()

    await event('role.given', '2026-12-28T09:00:00Z')
    const told = requests('/now').length
    await pass(50 * MINUTE)
    expect(requests('/now')).toHaveLength(told)
    await pass(15 * MINUTE)
    expect(proofsOf()!.events.find(({ type }) => type === 'role.given')).toMatchObject({ count: 3, last: '2026-12-28T09:00:00.000Z' })
    of.sets = []
    await pass(5 * MINUTE)
    expect(proofsOf()).toBeUndefined()
    for (const body of requests('/now')) expect(StudioLinkNow.safeParse(body).success).toBe(true)
    expect(one.errors).toEqual([])
  }, 60_000)

  test('are kept back when the settings say so', async () => {
    await pair()
    program(['proofs'], { contentRules: rulesWith({ id: 'gdpr', edition: 1 }).contentRules })
    await pass(3 * HOUR)
    expect(now()!.keepsBack).toEqual(['proofs'])
    expect(proofsOf()).toBeUndefined()
    expect(studio.seen.some(({ body }) => body.includes('role.given'))).toBe(false)
  }, 60_000)
})

test('of a cost that is kept back the numbers of the agents say nothing either', async () => {
  await pair()
  await t.store.inArea('finance', (tx) => addAgentCounts(tx, { calls: [{ at: new Date(`${DAY}T07:30:00Z`), package: 'refunds', agent: 'reader', costUsd: '0.75' }], ends: [] }))
  program(['cost'])
  await pass(HOUR)
  expect(studio.agentDays.size).toBe(0)
  expect(studio.agents.get('finance')).toMatchObject([{ agent: 'reader' }])
  expect(studio.seen.some(({ body }) => body.includes('0.75'))).toBe(false)
}, 60_000)

test('a budget of a unit counts the cost: it goes there with its mark, the log says so once, and it stays here again within minutes after that budget is gone', async () => {
  await pair()
  await count('done', '0.7')
  const one = program(['cost'])
  await pass(MINUTE)
  expect(day()).toMatchObject({ costUsd: '0', keptBack: ['cost'] })
  studio.countsCost = true
  await pass(6 * MINUTE)
  expect(day()).toMatchObject({ costUsd: '0.7', keptBack: ['cost'] })
  await pass(HOUR)
  expect(one.events().filter((event) => event === 'studio_cost_counts')).toHaveLength(1)
  studio.countsCost = false
  await pass(6 * MINUTE)
  expect(day()).toMatchObject({ costUsd: '0', keptBack: ['cost'] })
}, 60_000)

test('a Studio that is older than this message: the days and the agents go as before, what is kept back stays here all the same, and it is asked again after an hour', async () => {
  await pair()
  studio.knowsNow = false
  await count('done', '0.7')
  const one = program(['cost'])
  await pass(3 * HOUR)
  expect(requests('/now').length).toBeGreaterThanOrEqual(3)
  expect(requests('/now').length).toBeLessThanOrEqual(4)
  expect(day()).toMatchObject({ started: 1, costUsd: '0', keptBack: ['cost'] })
  studio.knowsNow = true
  await pass(66 * MINUTE)
  expect(now()).toMatchObject({ keepsBack: ['cost'] })
  expect([one.errors, one.events()]).toEqual([[], ['studio_connected']])
}, 60_000)

test('Studio is away for a day: nothing fails, and then what is true now arrives, not what was', async () => {
  await pair()
  let used = '1'
  const one = program([], { budgetOf: async () => ({ ...budget, usedUsd: used }) })
  studio.does = 'away'
  for (let hour = 0; hour < 24; hour++) {
    used = String(hour)
    await pass(HOUR)
  }
  studio.does = 'work'
  await pass(6 * MINUTE)
  expect(requests('/now').filter(({ areas }) => areas[0].budget.usedUsd !== '23').length).toBeGreaterThan(0)
  expect(now()!.areas[0]!.budget!.usedUsd).toBe('23')
  expect(one.errors).toEqual([])
}, 60_000)

test('no text is in what goes out: every string is a word, an id, a day, a time or a number', async () => {
  await pair()
  await count()
  program([], { budgetOf: async () => budget })
  await pass(HOUR)
  const strings = (value: unknown): string[] => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [])
  const all = ['/now', '/numbers', '/agents'].flatMap((path) => requests(path).flatMap(strings))
  expect(all.length).toBeGreaterThan(10)
  for (const text of all) expect(text).toMatch(/^(?:[a-z][a-z0-9-]{0,63}|\d{4}-\d\d-\d\d(?:T[\d:.]+Z)?|\d{1,12}(?:\.\d{1,6})?)$/)
}, 60_000)
