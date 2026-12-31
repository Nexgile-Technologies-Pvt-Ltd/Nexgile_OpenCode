/** The numbers above the runs and those of the time before (SEE-3), through HTTP: against an addition by hand, for filters made by chance, and for whoever sees only their own runs. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sameClockBefore } from '@nexgile/agent-runtime/ledger'
import { randomFrom } from '@nexgile/agent-runtime/testing'
import { addStart, putTrigger, roughMs } from '@nexgile/agent-runtime/store'
import { addTestRelease } from '@nexgile/agent-runtime/store/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const DAY_MS = 86_400_000
const WITH = 'firstWord,tokens,talks,people,scores,waited,toolCalls,saved'

let t: TestInstallation
let program: Program
let auditor: TestCaller
let employee: TestCaller
let abroad: TestCaller
const now = new Date()
const { below, pick } = randomFrom(2196)
const chance = (share: number): boolean => below(1_000) < share * 1_000

interface Known { id: string; at: Date; state: 'done' | 'failed'; cost: number; workedMs: number; firstWordMs: number | null; input: number; output: number; personMs: number; calls: number; saved: number | null; isOwn: boolean; talk: string | null; score: number | null; model: string }
const known: Known[] = []

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  program = await t.start({ parts: () => [] })
  auditor = await addPerson(program, 'auditor', { finance: ['auditor'] })
  employee = await addPerson(program, 'employee', { finance: ['employee'] })
  abroad = await addPerson(program, 'abroad', { sales: ['auditor'] })
  await program.runtime.store.inArea('finance', (tx) => putTrigger(tx, { id: 'form', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at: now }))
  for (let index = 0; index < 130; index++) {
    // the last 70 days, and the days around the night in which the clocks of Berlin were put back
    const at = index < 90 ? new Date(now.getTime() - 60_000 - below(70 * 24 * 3_600) * 1_000) : new Date(Date.UTC(2026, 9, 23, below(96), below(60)))
    const isOwn = chance(0.3)
    const one: Known = {
      id: await recordedRun(program, { at, events: [{ type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'event', id: 'form' }, input: {} }], startedBy: { kind: 'event', id: 'form' }, end: index % 6 === 0 ? 'failed' : 'done' }),
      at, isOwn, state: index % 6 === 0 ? 'failed' : 'done', cost: below(400), workedMs: below(40_000), firstWordMs: chance(0.6) ? below(5_000) : null, input: below(3) * 2_000, output: below(3) * 90, personMs: chance(0.3) ? 1 + below(9_000_000) : 0,
      calls: below(4), saved: chance(0.5) ? below(9) - 2 : null, talk: chance(0.3) ? `talk-${below(9)}` : null, score: chance(0.4) ? 1 + below(5) : null, model: pick(['house/large', 'house/small']),
    }
    known.push(one)
    if (isOwn) await program.runtime.store.inArea('finance', (tx) => addStart(tx, { runId: one.id, triggerId: 'form', forPerson: employee.id, accessKey: null, content: null, at, waits: false }))
  }
  await t.owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    for (const one of known) {
      await sql`update run_facts set cost_usd = ${one.cost}::numeric / 1000, worked_ms = ${one.workedMs}, first_word_ms = ${one.firstWordMs}, tokens_in = ${one.input}, tokens_out = ${one.output}, person_ms = ${one.personMs}, tool_calls = ${one.calls},
        saved_usd = ${one.saved}::numeric / 1000, uses = array[${`model:${one.model}`}], case_id = coalesce(${one.talk}, case_id), workflow = case when ${one.talk}::text is null then workflow else 'chat:clerk' end where run_id = ${one.id}`
      if (one.score !== null) await sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, chosen_at, ended_at) values ('finance', ${one.id}, 'clerk', 'refunds', '2026-12-01', '1.0.0', 'sample', 'x', 'judged', ${one.score}, now(), now())`
    }
  })
}, 60_000)
afterAll(() => t?.drop())

const get = (path: string, caller = auditor, area = 'finance') => call(program, caller, 'GET', `/api/v1/areas/${area}${path}`)
const numbers = async (query: string, caller = auditor) => {
  const { status, body } = await get(`/runs/numbers?${query}`, caller)
  expect([query, status, body.error?.message]).toEqual([query, 200, undefined])
  return body
}

const sum = (all: number[]): number => all.reduce((one, other) => one + other, 0)
const middle = (all: number[], share: number): number | null => (all.length === 0 ? null : roughMs(all.toSorted((a, b) => a - b)[Math.ceil(share * all.length) - 1]!))
/** What the cards say of these runs, added up by hand. */
function byHand(runs: Known[], seesScores: boolean) {
  const times = (ms: number[]) => ({ runs: ms.length, half: middle(ms, 0.5), p95: middle(ms, 0.95) })
  const talks = runs.filter(({ talk }) => talk !== null)
  const judged = runs.flatMap(({ score }) => score ?? [])
  const worked = runs.map(({ workedMs }) => workedMs)
  return {
    runs: runs.length, errors: runs.filter(({ state }) => state === 'failed').length, costUsd: String(sum(runs.map(({ cost }) => cost)) / 1000), priced: runs.filter(({ cost }) => cost > 0).length, timed: runs.length, half: middle(worked, 0.5), p95: middle(worked, 0.95),
    more: {
      firstWord: times(runs.flatMap(({ firstWordMs }) => firstWordMs ?? [])), waited: times(runs.flatMap(({ personMs }) => personMs || [])),
      tokens: { runs: runs.filter(({ input, output }) => input + output > 0).length, input: sum(runs.map(({ input }) => input)), output: sum(runs.map(({ output }) => output)) },
      talks: { runs: talks.length, talks: new Set(talks.map(({ talk }) => talk)).size }, people: { runs: runs.filter(({ isOwn }) => isOwn).length, people: runs.some(({ isOwn }) => isOwn) ? 1 : 0 },
      ...(seesScores && { scores: { runs: judged.length, judged: judged.length, mean: judged.length === 0 ? null : sum(judged) / judged.length } }),
      toolCalls: { runs: runs.filter(({ calls }) => calls > 0).length, calls: sum(runs.map(({ calls }) => calls)) }, saved: { runs: runs.filter(({ saved }) => saved !== null && saved !== 0).length, usd: String(sum(runs.map(({ saved }) => saved ?? 0)) / 1000) },
    },
  }
}

const day = (back: number): string => new Date(now.getTime() - back * DAY_MS).toISOString().slice(0, 10)
/** Filters as people make them, and what each of them means. */
function madeUp(): { query: string; fits: (run: Known) => boolean } {
  const fits: Array<(run: Known) => boolean> = []
  const query = new URLSearchParams(pick<Record<string, string>>([{ last: '24h' }, { last: '7d' }, { last: '7d' }, { last: '30d' }, { from: '2026-10-25', to: '2026-10-25' }, { from: '2026-10-26', to: '2026-10-26' }, { from: '2026-10-24', to: '2026-10-26' }, { from: '2026-12-01', to: '2026-12-31' }, { from: '2026-11-01', to: '2026-11-30' }, { from: day(20), to: day(8) }, { from: day(3) }]))
  const add = (field: string, value: string, fit: (run: Known) => boolean): void => {
    query.set(field, value)
    fits.push(fit)
  }
  if (chance(0.2)) add('state', 'failed,overdue', ({ state }) => state === 'failed')
  if (chance(0.3)) add('model', 'house/large', ({ model }) => model === 'house/large')
  if (chance(0.3)) add('longerThanMs', '9000', ({ workedMs }) => workedMs > 9_000)
  if (chance(0.2)) add('dearerThanUsd', '0.1', ({ cost }) => cost > 100)
  if (chance(0.4)) {
    const has = { tokens: ({ input, output }) => input + output > 0, first_word: ({ firstWordMs }) => firstWordMs !== null, wait: ({ personMs }) => personMs > 0, tool: ({ calls }) => calls > 0, talk: ({ talk }) => talk !== null, score: ({ score }) => score !== null, cache: ({ saved }) => (saved ?? 0) !== 0, person: ({ isOwn }) => isOwn, cost: ({ cost }) => cost > 0, time: () => true } satisfies Record<string, (run: Known) => boolean>
    const name = pick(Object.keys(has) as Array<keyof typeof has>)
    add('has', name, has[name])
  }
  return { query: query.toString(), fits: (run) => fits.every((fit) => fit(run)) }
}

describe('the numbers and those of the time before', () => {
  for (let index = 1; index <= 100; index++) {
    const { query, fits } = madeUp()
    const caller = index % 5 === 0 ? 'employee' : 'auditor'
    test(`are an addition by hand, ${index}: ${query}, ${caller}`, async () => {
      const [who, sees] = caller === 'auditor' ? [auditor, true] : [employee, false]
      const seen = known.filter((run) => fits(run) && (sees || (run.isOwn && !query.includes('has=score'))))
      for (const against of ['', '&against=before', '&against=year_ago']) {
        const body = await numbers(`${query}&with=${WITH}${against}`, who)
        const [from, to] = [new Date(body.from), new Date(body.to)]
        const within = seen.filter(({ at }) => at >= from && at < to)
        expect({ query, against, ...body }).toMatchObject({ query, against, ...byHand(within, sees) })
        // `toMatchObject` says nothing of what is there and should not be
        expect([body, ...body.bars].map(({ more }) => 'scores' in more)).toEqual([body, ...body.bars].map(() => sees))
        for (const bar of body.bars) expect({ bar: bar.from, ...bar }).toMatchObject({ bar: bar.from, ...byHand(within.filter(({ at }) => at >= new Date(bar.from) && at < new Date(bar.to)), sees) })
        // whoever asks for that time by hand gets the same numbers, and the list has as many runs
        const rest = new URLSearchParams(query)
        for (const name of ['last', 'from', 'to']) rest.delete(name)
        rest.set('from', body.from)
        rest.set('to', body.to)
        if (from >= to) continue
        const asked = await numbers(`${rest}&with=${WITH}&per=${body.per}`, who)
        expect({ query, against, runs: asked.runs, errors: asked.errors, cost: asked.costUsd, half: asked.half, more: asked.more }).toEqual({ query, against, runs: body.runs, errors: body.errors, cost: body.costUsd, half: body.half, more: body.more })
        const list = (await get(`/runs?${rest}&limit=200`, who)).body.runs
        expect(list.map(({ id }: { id: string }) => id).sort()).toEqual(within.map(({ id }) => id).sort())
      }
    })
  }
})

test('the numbers of before begin as long before, and say how far', async () => {
  const own = await numbers('last=7d&with=tokens')
  const before = await numbers('last=7d&with=tokens&against=before')
  expect(own.back).toBeUndefined()
  expect(before.back).toEqual({ days: 7 })
  const back = (at: string | Date) => sameClockBefore(new Date(at), { days: 7 }, 'Europe/Berlin')
  expect(before.from).toBe(back(own.from).toISOString())
  // until this time of the clock, and not until the end of that day
  expect(Math.abs(Date.parse(before.to) - back(new Date()).getTime())).toBeLessThan(60_000)
  expect(before.bars).toHaveLength(own.bars.length)
  expect((await numbers('from=2026-11-01&to=2026-11-30&against=before')).back).toEqual({ months: 1 })
  expect((await numbers('from=2026-11-01&to=2026-11-30&against=year_ago')).back).toEqual({ months: 12 })
  // on the night with 25 hours a day before is the same time of the clock, which is 25 hours away
  const night = await numbers('from=2026-10-26&to=2026-10-26&against=before')
  expect([night.from, night.to]).toEqual(['2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z'])
})

test('those that ended within the last hours stand beside those that had ended until then', async () => {
  // every run of this test ended when it was made
  const hours = 48
  const [own, before] = [await numbers(`last=30d&endedWithinHours=${hours}`), await numbers(`last=30d&endedWithinHours=${hours}&against=before`)]
  const before30 = (at: number) => sameClockBefore(new Date(at), { days: 30 }, 'Europe/Berlin').getTime()
  expect(own.runs).toBe(known.filter(({ at }) => at.getTime() > now.getTime() - hours * 3_600_000).length)
  expect(before.runs).toBe(known.filter(({ at }) => at.getTime() > before30(now.getTime() - hours * 3_600_000) && at.getTime() <= before30(now.getTime())).length)
})

test('a time without a beginning, one that is still to come, and a number that there is not are refused by name', async () => {
  for (const [query, field] of [['against=before', 'against'], ['to=2026-12-01&against=before', 'against'], ['from=2099-01-01&against=year_ago', 'against'], ['last=7d&against=yesterday', 'against'], ['last=7d&with=luck', 'with.0'], ['last=7d&has=luck', 'has']] as const) {
    const { status, body } = await get(`/runs/numbers?${query}`)
    expect([query, status, body.error.fields?.[0].field]).toEqual([query, 400, field])
  }
  // without the new fields the answer is as it was
  const plain = await numbers('last=7d')
  expect([plain.more, plain.back, plain.bars[0].more]).toEqual([undefined, undefined, undefined])
})

test('runs from before the new numbers: whoever asks for them hears that some are missing, and nobody else', async () => {
  const since = new Date(now.getTime() - 20 * DAY_MS)
  await t.owner`insert into run_sums_left (area_id, before_at, before_id) values ('finance', ${since}, 'x')`
  const part = ({ isComplete, completeFrom }: { isComplete: boolean; completeFrom: string | null }) => [isComplete, completeFrom]
  expect(part(await numbers('last=30d'))).toEqual([true, null])
  expect(part(await numbers('last=30d&with=tokens'))).toEqual([false, since.toISOString()])
  expect(part(await numbers('last=7d&with=tokens'))).toEqual([true, null])
  expect(part(await numbers('last=30d&with=tokens&against=before'))).toEqual([false, since.toISOString()])
  await t.owner`insert into run_facts_left (area_id, before_at, before_id) values ('finance', ${new Date(now.getTime() - 25 * DAY_MS)}, 'x')`
  expect(part(await numbers('last=30d&with=tokens'))).toEqual([false, since.toISOString()])
  await t.owner`update run_facts_left set before_at = 'infinity'`
  expect(part(await numbers('last=30d&with=tokens'))).toEqual([false, null])
  await t.owner`delete from run_facts_left`
  await t.owner`delete from run_sums_left`
})

test('another area has none of it', async () => {
  expect((await get(`/runs/numbers?last=30d&with=${WITH}`, abroad)).status).toBe(404)
  const { status, body } = await get(`/runs/numbers?last=30d&with=${WITH}&against=before`, abroad, 'sales')
  expect([status, body.of, body.runs, body.more.tokens, body.more.talks]).toEqual([200, 0, 0, { runs: 0, input: 0, output: 0 }, { runs: 0, talks: 0 }])
})

test('one run, then a new version of the package in the middle, one that was broken off, and one of 40 days', async () => {
  const all = '/runs/numbers?last=7d&with=tokens,firstWord,waited'
  const inSales = async (query: string) => (await get(query, abroad, 'sales')).body
  const add = async (id: string, minutes: number, version: string, state: string, workedMs: number) => {
    await recordedRun(program, { area: 'sales', id, at: new Date(now.getTime() - minutes * 60_000), release: { id: await versionOf(version), package: 'refunds' } })
    await t.owner`update run_facts set state = ${state}, worked_ms = ${workedMs}, cost_usd = 0.01 where area_id = 'sales' and run_id = ${id}`
  }
  const made = new Map<string, Promise<string>>()
  const versionOf = (version: string) => made.get(version) ?? made.set(version, addTestRelease(program.runtime.store, 'sales', version)).get(version)!
  await add('first', 60, '2.0.0', 'done', 1_000)
  expect(await inSales(all)).toMatchObject({ runs: 1, errors: 0, costUsd: '0.01', timed: 1, half: 1_000, p95: 1_000 })
  expect(await inSales(`${all}&against=before`)).toMatchObject({ runs: 0, errors: 0, costUsd: '0', timed: 0, half: null })
  await add('second', 50, '2.0.0', 'failed', 1_000)
  await add('stopped', 40, '2.1.0', 'canceled', 1_000)
  await add('slow', 30, '2.1.0', 'done', 40 * DAY_MS)
  // the runs of both versions; one that somebody broke off has not failed
  const both = await inSales(all)
  expect(both).toMatchObject({ runs: 4, errors: 1, costUsd: '0.04', timed: 4, half: 1_000 })
  expect(both.p95).toBeGreaterThanOrEqual(40 * DAY_MS)
  expect(both.p95).toBeLessThan(41 * DAY_MS)
})

test('an area without the part `runs` has neither these numbers nor a choice', async () => {
  const without = await createInstallation(undefined, undefined, { off: ['runs'] })
  try {
    const plain = await without.start({ parts: () => [] })
    const person = await addPerson(plain, 'auditor', { finance: ['auditor'] })
    const asked = async (method: string, path: string, body?: object): Promise<number> => (await call(plain, person, method, `/api/v1/areas/finance${path}`, body)).status
    expect([await asked('GET', `/runs/numbers?last=7d&with=${WITH}&against=before`), await asked('GET', '/run-look'), await asked('PUT', '/run-look', { cards: ['runs'] })]).toEqual([404, 404, 404])
  } finally {
    await without.drop()
  }
})
