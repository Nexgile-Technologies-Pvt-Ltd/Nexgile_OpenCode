/**
 * Reports of the use for any time (SEE-4, #2197) with the real tables: 200 of them, made by chance, against the single calls and runs one by one; then
 * months, people who are not named or have left, zones, prices, and runs from before.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spending } from '../../budgets/testing/index.ts'
import type { RunScope } from '../../contracts/index.ts'
import { dayOf } from '../../ledger/window.ts'
import { StoredRunRecord } from '../../record/index.ts'
import {
  countsByMonth, forgetUsagePerson, listRunsToPay, listUntoldUse, markUseTold, notePaid, noteUseDays, payOldRuns, readToldUse, roughMs, setToldUse, sumUsage, sumUse, timeOfPart, type ToldTimes, type ToldUse, USE_BY, type UseBy, type UsageBy, type UseDays, type UseKey, type UseLine, type UseQuestion, type UseReport, type UseSums,
} from '../../store/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { KEYS, StartsWorld, type TestArea } from '../../triggers/__tests__/world.ts'
import { daysBeside, daysOf, forgetRunsOfLeavers, USE_TIMES, UsageDesk, type UsageRules, USUAL_USAGE } from '../index.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const ZONE = 'Europe/Berlin'
const ALL = { runs: true, firstWord: true, scores: true }

let world: StartsWorld
let area: TestArea
let record: StoredRunRecord
let rules: UsageRules
let desk: UsageDesk
beforeAll(async () => {
  world = await StartsWorld.open()
  await world.sql`insert into people (id, issuer, subject, name, email, created_at) values ('mia', 'test', 'mia', 'Mia', 'mia@acme.test', now()), ('tom', 'test', 'tom', 'Tom', null, now()), ('olga', 'test', 'olga', 'Olga', null, now())`
})
afterAll(() => world?.drop())
beforeEach(() => open('2026-12-14T08:00:00.000Z'))

async function open(start: string): Promise<void> {
  area = await world.area(new ManualClock(start))
  record = new StoredRunRecord({ store: world.t.store, clock: area.clock, keys: KEYS })
  rules = { ...USUAL_USAGE, costCentres: [{ id: '4100', groups: ['service'] }, { id: '4200' }], costCentreFrom: 'centre' }
  desk = new UsageDesk({ store: world.t.store, clock: area.clock, rulesOf: () => rules })
}

/** The same row of numbers in every run of the test. */
function dice(seed: number): (most: number) => number {
  let at = seed
  return (most) => {
    at = (at * 48_271) % 2_147_483_647
    return at % most
  }
}

/** Two workflows, and what they get says the cost centre. */
const PACKAGE = Object.fromEntries(Object.entries({ ...spending(), ...spending({ id: 'letters' }) }).map(([path, text]) => [path, text.replace('properties: { order: { type: string } }', 'properties: { order: { type: string }, centre: { type: string } }')]))

let events = 0
interface Call {
  agent?: string
  model?: string
  connection?: string
  usd?: string | null
  tokens?: [input: number, cacheRead: number, output: number]
  thinking?: number | null
}
async function spend(runId: string, { agent = 'clerk', model = 'a', connection = 'house', usd = '0.10', tokens = [1_000, 0, 100], thinking = null }: Call = {}): Promise<void> {
  const [{ caseId, digest }] = (await world.sql`select r.case_id as "caseId", l.digest from runs r join releases l on l.id = r.release_id where r.id = ${runId}`) as [{ caseId: string; digest: string }]
  const scope: RunScope = { areaId: area.id, runId, caseId, releaseDigest: digest }
  await record.append({ scope, actor: { kind: 'agent', id: agent }, eventKey: `event ${events++}`, event: {
    type: 'model.called', v: thinking === null ? 1 : 5, step: 'ask-1', role: 'main', model: { connection, model, version: null },
    usage: { input: tokens[0], cacheRead: tokens[1], cacheWrite: 0, output: tokens[2], estimated: false }, costUsd: usd, failure: null,
    ...(thinking !== null && { measured: {
      beganAt: area.clock.now().toISOString(), ms: 900, sentMs: null, firstPieceMs: null, firstWordMs: null, writingMs: null, words: 1, thinking, thinkingUsd: null, cached: 0, stopped: null, tries: [], savedUsd: null,
    } }),
  } } as never)
}

interface Facts {
  state?: string
  workedMs?: number
  firstWordMs?: number | null
  personMs?: number
}
/** The run is over, and it was like this. */
async function end(runId: string, { state = 'done', workedMs = 1_000, firstWordMs = null, personMs = 0 }: Facts = {}): Promise<void> {
  await world.sql`update run_facts set state = ${state}, worked_ms = ${workedMs}, first_word_ms = ${firstWordMs}, person_ms = ${personMs}, working_since = null where run_id = ${runId}`
}
/** One more answer in a conversation: its run belongs to the same case. */
async function talk(runId: string, first: string | null): Promise<void> {
  if (first !== null) await world.sql`update runs set case_id = (select case_id from runs where id = ${first}) where id = ${runId}`
  await world.sql`update runs set workflow = 'chat:clerk' where id = ${runId}`
  await world.sql`update run_facts f set workflow = 'chat:clerk', case_id = r.case_id, begins_talk = begins_talk(f.area_id, f.run_id, r.case_id, 'chat:clerk', f.at) from runs r where r.id = f.run_id and f.run_id = ${runId}`
}
const judged = (runId: string, agent: string, score: number): Promise<unknown> =>
  world.sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, chosen_at, ended_at, state, score) values (${area.id}, ${runId}, ${agent}, 'orders', '2026-12-01', '1.0.0', 'sample', ${runId}, now(), now(), 'judged', ${score})`

const ask = async (question: Partial<UseQuestion> & { days: UseDays }): Promise<UseReport> =>
  (await area.inArea((tx) => sumUse(tx, { beside: null, by: 'package', then: null, saves: [], asks: ALL, ...question })))!
const nameOf = (key: UseKey): string => {
  switch (key.by) {
    case 'package': return key.package
    case 'agent': return `${key.package} ${key.agent}`
    case 'workflow': return `${key.package} ${key.workflow}`
    case 'release': return `${key.package} ${key.release}`
    case 'model': return `${key.connection}/${key.model}`
    case 'person': return `${key.kind} ${key.id}`.trim()
    case 'cost_centre': return key.costCentre
    case 'choice': return `${key.package} ${key.choices.map(({ name, key: chosen }) => `${name}=${chosen}`).join(' ')}`
    default: return key.at
  }
}
const shown = <T>(lines: readonly UseLine[], what: (sums: UseSums) => T): Record<string, T> => Object.fromEntries(lines.map(({ key, sums }) => [nameOf(key), what(sums)]))

/** Exact sums of decimals, as whole numbers of the tenth digit behind the point. */
const units = (usd: string): bigint => {
  const [whole = '0', rest = ''] = usd.split('.')
  return BigInt(whole) * 10n ** 12n + BigInt(rest.padEnd(12, '0'))
}
const exact = (sum: bigint): string => {
  const text = String(sum).padStart(13, '0')
  return `${text.slice(0, -12)}.${text.slice(-12)}`.replace(/\.?0+$/, '')
}
const unitsOf = (parts: Iterable<string>): bigint => [...parts].reduce((sum, usd) => sum + units(usd), 0n)

interface RawCall {
  run: string
  day: string
  agent: string
  model: string
  usd: string | null
  input: number
  cached: number
  output: number
}
interface RawRun {
  id: string
  at: Date
  package: string
  workflow: string
  release: string
  centre: string
  /** Of an area with several accounts under one name of a package: with which the run worked. */
  chosen: Record<string, { key: string }> | null
  payer: string
  state: string
  workedMs: number
  firstWordMs: number | null
  personMs: number
  talks: boolean
  agents: string[]
  models: string[]
  score: number | null
}

/** The report as a person would add it up from the single calls and runs, with a pencil. */
class Pencil {
  private readonly byId: ReadonlyMap<string, RawRun>
  constructor(readonly calls: RawCall[], readonly runs: RawRun[], readonly saves: UseQuestion['saves']) {
    this.byId = new Map(runs.map((run) => [run.id, run]))
  }

  static async read(saves: UseQuestion['saves']): Promise<Pencil> {
    const calls = (await world.sql`
      select e.run_id as run, e.at, e.actor_id as agent, 'house/' || (e.details #>> '{model,model}') as model, e.details ->> 'costUsd' as usd,
        (e.details #>> '{usage,input}')::int + (e.details #>> '{usage,cacheRead}')::int as input, (e.details #>> '{usage,cacheRead}')::int as cached, (e.details #>> '{usage,output}')::int as output
      from run_events e where e.area_id = ${area.id} and e.type = 'model.called'`) as Array<RawCall & { at: Date }>
    const runs = (await world.sql`
      select f.run_id as id, f.at, f.package, f.workflow, f.release_id as release, coalesce(f.cost_centre, '') as centre, r.connections as chosen, trim(p.kind || ' ' || p.payer) as payer, f.state, f.worked_ms::int as "workedMs", f.first_word_ms::int as "firstWordMs",
        f.person_ms::int as "personMs", f.begins_talk as talks, array(select substring(u from 7) from unnest(f.uses) u where u like 'agent:%') as agents, array(select substring(u from 7) from unnest(f.uses) u where u like 'model:%') as models, q.score
      from run_facts f join runs r on r.area_id = f.area_id and r.id = f.run_id cross join lateral usage_payer(f.area_id, f.run_id, true) p left join quality_runs q on q.run_id = f.run_id where f.area_id = ${area.id}`) as RawRun[]
    return new Pencil(calls.map(({ at, ...call }) => ({ ...call, day: dayOf(at, ZONE) })), runs, saves)
  }

  private timeKey(by: UseBy, day: string): string {
    if (by === 'month') return day.slice(0, 7)
    if (by === 'day') return day
    const date = new Date(`${day}T00:00:00Z`)
    return new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10)
  }
  /** In which lines of `by` a run stands that began on `day`. */
  private keys(by: UseBy, run: RawRun, day: string): string[] {
    switch (by) {
      case 'package': return [run.package]
      case 'workflow': return [`${run.package} ${run.workflow}`]
      case 'release': return [`${run.package} ${run.release}`]
      case 'cost_centre': return [run.centre]
      case 'choice': return [run.chosen ? `${run.package} ${Object.entries(run.chosen).map(([name, { key }]) => `${name}=${key}`).toSorted().join(' ')}` : ' ']
      case 'person': return [run.payer]
      case 'agent': return (run.agents.length > 0 ? run.agents : ['']).map((agent) => `${run.package} ${agent}`)
      case 'model': return run.models.length > 0 ? run.models : ['/']
      default: return [this.timeKey(by, day)]
    }
  }
  private keyOfCall(by: UseBy, call: RawCall): string {
    if (by === 'agent') return `${this.byId.get(call.run)!.package} ${call.agent}`
    if (by === 'model') return call.model
    return this.keys(by, this.byId.get(call.run)!, call.day)[0]!
  }

  callsIn({ from, to }: UseDays, keys: Array<[UseBy, string]>): RawCall[] {
    return this.calls.filter((call) => call.day >= from && call.day <= to && keys.every(([by, key]) => this.keyOfCall(by, call) === key))
  }
  runsIn({ from, to }: UseDays, keys: Array<[UseBy, string]>): RawRun[] {
    return this.runs.filter((run) => {
      const day = dayOf(run.at, ZONE)
      return day >= from && day <= to && keys.every(([by, key]) => this.keys(by, run, day).includes(key))
    })
  }
  /** What the same lines had in the days beside them, the first day beside the first. */
  before({ days, beside, byMonth, isBoth }: { days: UseDays; beside: UseDays; byMonth: boolean; isBoth: boolean }, keys: Array<[UseBy, string]>): UseSums['before'] {
    const apart = Math.round((Date.parse(days.from) - Date.parse(beside.from)) / DAY)
    const months = (Number(days.from.slice(0, 4)) - Number(beside.from.slice(0, 4))) * 12 + Number(days.from.slice(5, 7)) - Number(beside.from.slice(5, 7))
    if (keys.some(([by]) => (by === 'week' && apart % 7 !== 0) || (by === 'month' && !(days.from.endsWith('-01') && beside.from.endsWith('-01'))))) return null
    const isLike = (day: string, runKeys: (by: UseBy) => string[]): boolean => day >= beside.from && day <= beside.to && keys.every(([by, key]) => {
      if (by === 'month') return new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + months, 1)).toISOString().slice(0, 7) === key
      if (by === 'day' || by === 'week') return this.timeKey(by, new Date(Date.parse(day) + apart * DAY).toISOString().slice(0, 10)) === key
      return runKeys(by).includes(key)
    })
    const calls = this.calls.filter((call) => isLike(call.day, (by) => [this.keyOfCall(by, call)]))
    const runs = this.runs.filter((run) => run.models.length > 0 && isLike(dayOf(run.at, ZONE), (by) => this.keys(by, run, '')))
    return { costUsd: exact(unitsOf(calls.map(({ usd }) => usd ?? '0'))), runs: byMonth ? new Set(calls.map(({ run }) => run)).size : isBoth ? null : runs.length }
  }
  savedBy(run: RawRun): number | null {
    const save = this.saves.find(({ package: name, workflow, agent }) => name === run.package && run.workflow === (workflow ?? `chat:${agent}`))
    if (!save) return null
    return (save.workflow === undefined ? run.talks : run.state === 'done') ? save.minutes : null
  }
}
const part = (sorted: number[], share: number): number => sorted[Math.ceil(sorted.length * share) - 1]!
const times = (all: number[]) => {
  const sorted = all.toSorted((a, b) => a - b)
  return sorted.length === 0 ? null : { runs: sorted.length, middle: roughMs(part(sorted, 0.5)), mean: Math.round(sorted.reduce((sum, ms) => sum + ms, 0) / sorted.length), p95: roughMs(part(sorted, 0.95)) }
}
const sum = (numbers: Array<number | null>): number | null => numbers.reduce<number | null>((all, one) => (one === null ? all : (all ?? 0) + one), null)

/** Two accounts at one supplier, and one of them with a ledger beside it. */
const CHOSEN = [
  '{"supplier":{"key":"south","connection":"shop-south"}}', '{"supplier":{"key":"north","connection":"shop-north"}}',
  '{"supplier":{"key":"south","connection":"shop-south"},"ledger":{"key":"de","connection":"ledger-de"}}',
] as const
/** So many runs with calls over some months, with everything that a report tells made by chance. */
async function work(count: number, seed: number): Promise<void> {
  const next = dice(seed)
  const talks: string[] = []
  const names = ['a', 'b', 'c']
  for (let n = 0; n < count; n++) {
    const by = [{ by: { kind: 'person', id: 'mia' } }, { by: { kind: 'person', id: 'tom' } }, { by: { kind: 'api', id: 'mailbox' } }, { by: { kind: 'api', id: 'daily' } }][next(4)] as object
    const run = await area.started({ order: `${seed}-${n}`, ...(next(3) > 0 && { centre: ['4100', '4200'][next(2)]! }) }, { workflow: ['returns', 'letters'][next(2)]!, ...by })
    if (n % 5 < 3) await world.sql`update runs set connections = ${CHOSEN[n % 5]!}::text::jsonb where id = ${run}`
    if (next(3) === 0) {
      await talk(run, next(2) === 0 ? null : (talks.at(-1) ?? null))
      talks.push(run)
    }
    for (let call = next(4); call > 0; call--) {
      await spend(run, { agent: ['clerk', 'writer'][next(2)]!, model: names[next(3)]!, usd: next(8) === 0 ? null : `0.${String(1 + next(999_999)).padStart(6, '0')}${next(10)}`, tokens: [next(9_000), next(5_000), next(900)] })
      // now and then a run goes on for days, also over the end of a month
      await area.clock.advance(next(6) === 0 ? next(9 * DAY) : next(HOUR))
    }
    if (next(12) > 0) await end(run, { state: ['done', 'done', 'done', 'done', 'failed', 'canceled', 'overdue'][next(7)]!, workedMs: next(2) === 0 ? next(5_000) : next(90 * 60_000), firstWordMs: next(2) === 0 ? null : next(20_000), personMs: next(4) === 0 ? 1 + next(HOUR) : 0 })
    if (next(6) === 0) await judged(run, 'clerk', 1 + next(5))
    await area.clock.advance(next(1.4 * DAY))
  }
}

describe('any days, by one thing or by two', () => {
  test('200 reports made by chance are those that a person adds up from the single calls and runs, and every sum is that of the whole to the last digit', async () => {
    await open('2026-08-20T08:00:00.000Z')
    await area.addKey('mailbox', 'olga')
    await area.activate(PACKAGE)
    await desk.ready(area.id)
    await work(220, 7)
    const saves = [{ package: 'orders', workflow: 'returns', minutes: 12 }, { package: 'orders', agent: 'clerk', minutes: 4.5 }]
    const pencil = await Pencil.read(saves)
    const today = dayOf(area.clock.now(), ZONE)
    expect(today > '2026-12-10').toBe(true)

    const next = dice(4_711)
    let differ = 0
    let several = 0
    let months = 0
    for (let n = 0; n < 200; n++) {
      const time = next(4) === 0 ? null : USE_TIMES[next(USE_TIMES.length)]!
      const from = dayOf(new Date(Date.parse('2026-08-20T12:00:00Z') + next(110) * DAY), ZONE)
      const days = time ? daysOf(time, today) : { from, to: dayOf(new Date(Date.parse(`${from}T12:00:00Z`) + next(80) * DAY), ZONE) }
      const beside = next(3) === 0 ? null : daysBeside(next(2) === 0 ? 'before' : 'year_ago', time, days, today)
      const by = USE_BY[next(USE_BY.length)]!
      const then = next(3) === 0 ? null : USE_BY[next(USE_BY.length)]!
      if (by === then) continue
      const report = await ask({ days, beside, by, then, saves })
      const about = JSON.stringify({ n, time, days, beside, by, then })
      const byMonth = countsByMonth({ days, beside, by, then })
      if (byMonth) months++
      const both = [by, then].includes('agent') && [by, then].includes('model')

      const check = (sums: UseSums, keys: Array<[UseBy, string]>): void => {
        const [calls, runs] = [pencil.callsIn(days, keys), pencil.runsIn(days, keys)]
        const facts = { costUsd: units(sums.costUsd), calls: sums.calls, callsWithoutPrice: sums.callsWithoutPrice, tokensIn: sums.tokensIn, tokensCached: sums.tokensCached, tokensOut: sums.tokensOut }
        const payers = new Set(calls.map(({ run }) => pencil.runs.find(({ id }) => id === run)!.payer).filter((payer) => payer.startsWith('person')))
        expect({ about, keys, ...facts, people: sums.people }).toEqual({
          about, keys, costUsd: unitsOf(calls.map(({ usd }) => usd ?? '0')), calls: calls.length, callsWithoutPrice: calls.filter(({ usd }) => usd === null).length,
          tokensIn: calls.reduce((all, { input }) => all + input, 0), tokensCached: calls.reduce((all, { cached }) => all + cached, 0), tokensOut: calls.reduce((all, { output }) => all + output, 0), people: payers.size,
        })
        const isBoth = keys.length === 2 && both
        // in a month a run counts with what it asked in it, else on the day on which it began
        const asked = byMonth ? new Set(calls.map(({ run }) => run)).size : isBoth ? null : runs.filter(({ models }) => models.length > 0).length
        expect({ about, keys, runs: sums.runs }).toEqual({ about, keys, runs: asked })
        expect({ about, keys, before: sums.before }).toEqual({ about, keys, before: beside === null ? null : pencil.before({ days, beside, byMonth, isBoth }, keys) })
        if (isBoth) {
          expect({ about, ofRuns: sums.ofRuns, firstWord: sums.firstWord, score: sums.score }).toEqual({ about, ofRuns: null, firstWord: null, score: null })
          return
        }
        const over = runs.filter(({ state }) => ['done', 'failed', 'canceled', 'overdue'].includes(state))
        expect({ about, keys, ofRuns: sums.ofRuns, firstWord: sums.firstWord }).toEqual({
          about, keys, firstWord: times(runs.flatMap(({ firstWordMs }) => (firstWordMs === null ? [] : [firstWordMs]))),
          ofRuns: {
            all: runs.length, talks: runs.filter(({ talks }) => talks).length, failed: runs.filter(({ state }) => state === 'failed' || state === 'overdue').length, waited: runs.filter(({ personMs }) => personMs > 0).length,
            worked: times(over.map(({ workedMs }) => workedMs)), savedMinutes: sum(runs.map((run) => pencil.savedBy(run))),
          },
        })
      }
      check(report.total, [])
      for (const line of report.lines) {
        check(line.sums, [[by, nameOf(line.key)]])
        for (const one of line.lines) check(one.sums, [[by, nameOf(line.key)], [then!, nameOf(one.key)]])
      }
      // what is added up is the whole, by one thing and by two
      const inner = report.lines.flatMap(({ lines }) => lines)
      for (const lines of [report.lines, ...(then ? [inner] : [])]) {
        if (unitsOf(lines.map(({ sums }) => sums.costUsd)) !== units(report.total.costUsd)) differ++
        for (const what of ['calls', 'callsWithoutPrice', 'tokensIn', 'tokensCached', 'tokensOut', 'tools'] as const) if (lines.reduce((all, { sums }) => all + sums[what], 0) !== report.total[what]) differ++
      }
      for (const line of then ? report.lines : []) if (unitsOf(line.lines.map(({ sums }) => sums.costUsd)) !== units(line.sums.costUsd)) differ++
      if (report.lines.reduce((all, { sums }) => all + (sums.runs ?? 0), 0) > (report.total.runs ?? 0)) several++
    }
    expect(differ).toBe(0)
    expect(several).toBeGreaterThan(5)
    expect(months).toBeGreaterThan(10)
  }, 300_000)
})

describe('what Studio is told', () => {
  /** What the told lines come to that `isIn` says yes to: as Studio adds them up. */
  const added = (lines: readonly ToldUse[]) => {
    const all = (of: (one: ToldUse) => number): number => lines.reduce((sum, one) => sum + of(one), 0)
    const timesOf = (of: (one: ToldUse) => ToldTimes) => {
      const steps = new Map<number, number>()
      for (const [ms, n] of lines.flatMap((one) => of(one).steps)) steps.set(ms, (steps.get(ms) ?? 0) + n)
      const sorted = [...steps].toSorted(([a], [b]) => a - b)
      const count = sorted.reduce((sum, [, n]) => sum + n, 0)
      return count === 0 ? null : { runs: count, middle: timeOfPart(sorted, count, 0.5), mean: Math.round(all((one) => of(one).sum) / count), p95: timeOfPart(sorted, count, 0.95) }
    }
    const saved = lines.flatMap(({ savedMinutes }) => savedMinutes ?? [])
    const thinking = lines.flatMap(({ tokensThinking }) => tokensThinking ?? [])
    const judged = all((one) => one.judged)
    return {
      costUsd: exact(unitsOf(lines.map(({ costUsd }) => costUsd))), calls: all((one) => one.calls), callsWithoutPrice: all((one) => one.callsWithoutPrice), tokensIn: all((one) => one.tokensIn), tokensCached: all((one) => one.tokensCached),
      tokensOut: all((one) => one.tokensOut), tokensThinking: thinking.length === 0 ? null : thinking.reduce((sum, one) => sum + one, 0), runs: all((one) => one.runs), firstWord: timesOf((one) => one.firstWord),
      ofRuns: { all: all((one) => one.allRuns), talks: all((one) => one.talks), failed: all((one) => one.failed), waited: all((one) => one.waited), worked: timesOf((one) => one.worked), savedMinutes: saved.length === 0 ? null : saved.reduce((sum, one) => sum + Number(one), 0) },
      score: judged === 0 ? null : { judged, mean: all((one) => Number(one.scoreSum)) / judged },
    }
  }
  const same = ({ costUsd, calls, callsWithoutPrice, tokensIn, tokensCached, tokensOut, tokensThinking, runs, ofRuns, firstWord, score }: UseSums) =>
    ({ costUsd, calls, callsWithoutPrice, tokensIn, tokensCached, tokensOut, tokensThinking, runs, firstWord, ofRuns, score })
  const daysFrom = (from: string, to: string): string[] => Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1 }, (_, n) => new Date(Date.parse(from) + n * DAY).toISOString().slice(0, 10))

  test('adds up day by day to the reports of the area, by whatever they are, and names people only when it may', async () => {
    await open('2026-08-20T08:00:00.000Z')
    await area.addKey('mailbox', 'olga')
    await area.activate(PACKAGE)
    await desk.ready(area.id)
    await work(150, 91)
    const saves = [{ package: 'orders', workflow: 'returns', minutes: 12 }, { package: 'orders', agent: 'clerk', minutes: 4.5 }]
    const told = new Map<string, ToldUse[]>()
    for (const day of daysFrom('2026-08-18', dayOf(area.clock.now(), ZONE))) told.set(day, await area.inArea((tx) => readToldUse(tx, day, { people: true, saves })))
    const next = dice(17)
    let compared = 0
    for (let n = 0; n < 40; n++) {
      const from = dayOf(new Date(Date.parse('2026-08-20T12:00:00Z') + next(70) * DAY), ZONE)
      const days = { from, to: dayOf(new Date(Date.parse(`${from}T12:00:00Z`) + next(60) * DAY), ZONE) }
      const by = (['package', 'agent', 'workflow', 'release', 'model', 'person', 'cost_centre'] as const)[n % 7]!
      // a report of one month counts a run in each month in which it asked a model, and Studio does not
      if (countsByMonth({ days, beside: null, by, then: null })) continue
      const report = await ask({ days, by, saves })
      const lines = daysFrom(days.from, days.to).flatMap((day) => told.get(day) ?? [])
      expect(added(lines.filter(({ of }) => of === 'all'))).toEqual(same(report.total) as never)
      const [of, keyOf] = by === 'person' ? (['all', (one: ToldUse) => `${one.who!.kind} ${one.who!.id}`.trim()] as const)
        : by === 'cost_centre' ? (['all', (one: ToldUse) => one.costCentre] as const) : by === 'package' ? (['all', (one: ToldUse) => one.package] as const)
        : by === 'model' ? (['model', (one: ToldUse) => (one.name === '' ? '/' : `house/${one.name}`)] as const) : ([by, (one: ToldUse) => `${one.package} ${one.name}`] as const)
      const groups = Map.groupBy(lines.filter((one) => one.of === of), keyOf)
      const expected = new Map(report.lines.map(({ key, sums }) => [key.by === 'release' ? `${key.package} ${key.version}` : nameOf(key), same(sums)]))
      expect([...groups.keys()].toSorted()).toEqual([...expected.keys()].toSorted())
      for (const [key, some] of groups) expect({ by, key, ...added(some) }).toEqual({ by, key, ...expected.get(key)! } as never)
      compared += groups.size
    }
    expect(compared).toBeGreaterThan(60)
    expect([...told.values()].flat().find(({ who }) => who?.id === 'mia')?.who).toEqual({ kind: 'person', id: 'mia', name: 'Mia', email: 'mia@acme.test' })

    // Studio knows no connections: a run that asked one model over two of them has it once
    await area.clock.advance(2 * DAY)
    const twice = await area.started({ order: 'twice' }, PEOPLE)
    await spend(twice)
    await spend(twice, { connection: 'spare' })
    const today = await area.inArea((tx) => readToldUse(tx, dayOf(area.clock.now(), ZONE), { people: false, saves: [] }))
    expect(today.filter(({ of }) => of === 'model')).toMatchObject([{ name: 'a', runs: 1, allRuns: 1, calls: 2, costUsd: '0.2' }])

    // without people the same day has the same sums, and nobody in it
    const busy = [...told].toSorted(([, a], [, b]) => b.length - a.length)[0]!
    const unnamed = await area.inArea((tx) => readToldUse(tx, busy[0], { people: false, saves }))
    expect(unnamed.every(({ who }) => who === null) && unnamed.length < busy[1].length).toBe(true)
    expect(added(unnamed.filter(({ of }) => of === 'all'))).toEqual(added(busy[1].filter(({ of }) => of === 'all')))
    expect(JSON.stringify(unnamed)).not.toMatch(/mia|tom|olga|mailbox|daily/i)
  }, 120_000)

  test('each day that changed is told again, once: after a call, an end and a score, when somebody left, and all of them to another place', async () => {
    // Studio is told nothing that is older than 402 days, by the clock of the database: so this happens in the last weeks, whenever the test runs
    const began = dayOf(new Date(Date.now() - 30 * DAY), ZONE)
    await open(`${began}T08:00:00.000Z`)
    const ended = dayOf(new Date(area.clock.now().getTime() + 2 * DAY), ZONE)
    await active()
    const untold = async (): Promise<string[]> => (await area.inArea((tx) => listUntoldUse(tx, 1_000))).map(({ day }) => day)
    const tellAll = async (to = 'studio'): Promise<void> => area.inArea(async (tx) => markUseTold(tx, await listUntoldUse(tx, 1_000), to))
    const run = await area.started({ order: '1' }, PEOPLE)
    await spend(run)
    // nobody has said that Studio may know it
    await area.inArea((tx) => noteUseDays(tx, { runs: [run], times: [area.clock.now()] }))
    expect(await untold()).toEqual([])
    await area.inArea((tx) => setToldUse(tx, 'numbers', 'studio'))
    const first = await untold()
    expect(first).toContain(began)
    await tellAll()
    expect(await untold()).toEqual([])
    await area.inArea((tx) => setToldUse(tx, 'numbers', 'studio'))
    expect(await untold()).toEqual([])

    // it ends two days after it began: both days are others now
    await area.clock.advance(2 * DAY)
    await end(run)
    await area.inArea((tx) => noteUseDays(tx, { runs: [run], times: [area.clock.now()] }))
    expect(await untold()).toEqual([ended, began])
    // something came while it was on its way: that is still to be told
    const sent = await area.inArea((tx) => listUntoldUse(tx, 1_000))
    await area.inArea((tx) => noteUseDays(tx, { runs: [run] }))
    await area.inArea((tx) => markUseTold(tx, sent, 'studio'))
    expect(await untold()).toEqual([began])
    await tellAll()

    // more than before, and another place: every day once more. What an old place got does not count for the new one
    await area.inArea((tx) => setToldUse(tx, 'people', 'studio'))
    expect(await untold()).toEqual(expect.arrayContaining([began, ended]))
    await tellAll()
    await area.inArea((tx) => setToldUse(tx, 'people', 'another'))
    await tellAll('studio')
    expect((await untold()).length).toBeGreaterThan(1)
    await tellAll('another')

    // Mia has left: the days in which Mia stood are told again, with a number in that place
    await area.inArea((tx) => forgetUsagePerson(tx, 'mia', area.clock.now()))
    await forgetRunsOfLeavers(world.t.store, area.id)
    expect(await untold()).toEqual(expect.arrayContaining([began, ended]))
    const after = await area.inArea((tx) => readToldUse(tx, began, { people: true, saves: [] }))
    expect(new Set(after.map(({ who }) => who!.kind))).toEqual(new Set(['gone']))
    expect(JSON.stringify(after)).not.toMatch(/mia/i)
    await tellAll('another')

    // nobody is named any more
    rules = { ...rules, byPerson: false }
    await desk.ready(area.id)
    expect((await untold()).length).toBeGreaterThan(1)
    await area.inArea((tx) => setToldUse(tx, 'no', 'another'))
    expect(await untold()).toEqual([])
    await area.inArea((tx) => noteUseDays(tx, { runs: [run] }))
    expect(await untold()).toEqual([])
  })
})

const DECEMBER = { from: '2026-12-01', to: '2026-12-31' }
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' }
const PEOPLE = { by: { kind: 'person', id: 'mia' } } as const
const active = async (): Promise<void> => {
  await area.addKey('mailbox', 'olga')
  await area.activate(PACKAGE)
  await desk.ready(area.id)
}

describe('a month', () => {
  test('has the same numbers as the report of a month, by everything that both can', async () => {
    await open('2026-10-20T08:00:00.000Z')
    await active()
    await work(60, 11)
    for (const month of ['2026-11', '2026-12']) {
      const days = { from: `${month}-01`, to: dayOf(new Date(Date.UTC(2026, Number(month.slice(5)), 0, 12)), ZONE) }
      for (const by of ['package', 'agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'day'] as const satisfies ReadonlyArray<UseBy & UsageBy>) {
        const old = await area.inArea((tx) => sumUsage(tx, { month, by }))
        const { total, lines } = await ask({ days, beside: daysBeside('before', null, days, '2026-12-31'), by, asks: { runs: false, firstWord: false, scores: false } })
        const numbers = ({ costUsd, runs, calls, callsWithoutPrice, tokensIn, tokensCached, tokensOut, tools }: Pick<UseSums, 'costUsd' | 'calls' | 'callsWithoutPrice' | 'tokensIn' | 'tokensCached' | 'tokensOut' | 'tools' | 'runs'>) =>
          ({ costUsd, runs, calls, callsWithoutPrice, tokensIn, tokensCached, tokensOut, tools })
        expect({ by, total: numbers(total), before: total.before }).toEqual({ by, total: numbers(old.total), before: old.before })
        expect(total.calls).toBeGreaterThan(10)
        const order = (a: { costUsd: string }, b: { costUsd: string }) => Number(b.costUsd) - Number(a.costUsd)
        // the days of a month stood alone in the old report
        expect({ by, lines: lines.map(({ sums }) => ({ ...numbers(sums), before: by === 'day' ? null : sums.before })).toSorted(order) }).toEqual({ by, lines: old.lines.map((line) => ({ ...numbers(line), before: line.before })).toSorted(order) })
      }
    }
  }, 120_000)

  test('counts a run in each month in which it asked a model, and a quarter counts it once', async () => {
    await open('2026-11-30T22:00:00.000Z')
    await active()
    const run = await area.started({ order: '1' }, PEOPLE)
    await spend(run)
    await area.clock.advance(3 * HOUR)
    await spend(run, { usd: '0.20' })
    const runsIn = async (days: UseDays, by: UseBy = 'package'): Promise<unknown> => {
      const { total, lines } = await ask({ days, by })
      return { runs: total.runs, costUsd: total.costUsd, lines: shown(lines, ({ runs, costUsd }) => `${runs} ${costUsd}`) }
    }
    expect(await runsIn(NOVEMBER)).toEqual({ runs: 1, costUsd: '0.1', lines: { orders: '1 0.1' } })
    expect(await runsIn({ from: '2026-12-01', to: '2026-12-01' })).toEqual({ runs: 1, costUsd: '0.2', lines: { orders: '1 0.2' } })
    expect(await runsIn({ from: '2026-10-01', to: '2026-12-01' }, 'month')).toEqual({ runs: 1, costUsd: '0.3', lines: { '2026-11': '1 0.1', '2026-12': '0 0.2' } })
  })
})

describe('what else a line says', () => {
  test('tokens for thinking, scores, time saved and conversations', async () => {
    await active()
    const first = await area.started({ order: '1' }, PEOPLE)
    await talk(first, null)
    await spend(first, { thinking: 40 })
    await end(first, { workedMs: 2_000, firstWordMs: 700 })
    await area.clock.advance(HOUR)
    const second = await area.started({ order: '2' }, PEOPLE)
    await talk(second, first)
    await spend(second, { model: 'b' })
    await end(second, { state: 'failed', workedMs: 10_000 })
    const third = await area.started({ order: '3' })
    await spend(third, { agent: 'writer', thinking: 5 })
    await end(third, { personMs: 5 })
    await judged(first, 'clerk', 4)
    await judged(third, 'writer', 1)
    // chosen for another reason than by lot: that says nothing about the agent
    await world.sql`update quality_runs set why = 'mark' where run_id = ${third}`
    const { total, lines } = await ask({ days: DECEMBER, by: 'agent', saves: [{ package: 'orders', agent: 'clerk', minutes: 6 }, { package: 'orders', workflow: 'returns', minutes: 30 }] })
    expect(total).toMatchObject({ runs: 3, people: 1, tokensThinking: 45, score: { judged: 1, mean: 4 }, firstWord: { runs: 1, middle: 700, mean: 700, p95: 700 }, ofRuns: { all: 3, talks: 1, failed: 1, waited: 1, savedMinutes: 36 } })
    // one conversation with two answers has saved the six minutes once, also when its second answer has failed
    expect(shown(lines, ({ tokensThinking, ofRuns, score }) => [tokensThinking, ofRuns!.talks, ofRuns!.savedMinutes, score?.mean ?? null])).toEqual({ 'orders clerk': [40, 1, 6, 4], 'orders writer': [5, 0, 30, null] })
    expect(shown((await ask({ days: DECEMBER, by: 'model' })).lines, ({ tokensThinking }) => tokensThinking)).toEqual({ 'house/a': 45, 'house/b': null })
  })

  test('a new price counts from then on, a call without a price is told and adds nothing, and one run alone is its own middle and its own slowest', async () => {
    await active()
    const spent = async (agent: string, usd: string | null, facts: Facts): Promise<void> => {
      const run = await area.started({ order: `n${events}` })
      await spend(run, { agent, usd })
      await end(run, facts)
    }
    await spent('clerk', '0.10', { workedMs: 4_000 })
    await area.clock.advance(DAY)
    // the same call for the price of today, and one of a model that nobody has given a price
    await spent('clerk', '0.137', { workedMs: 8_000 })
    await spent('clerk', null, { workedMs: 6_000 })
    await spent('writer', '0.000000000001', { workedMs: 47_300, firstWordMs: 1_300, state: 'failed' })
    const { total, lines } = await ask({ days: DECEMBER, by: 'agent', then: 'day' })
    expect([total.costUsd, total.calls, total.callsWithoutPrice, total.ofRuns!.all]).toEqual(['0.237000000001', 4, 1, 4])
    expect(shown(lines, ({ costUsd, callsWithoutPrice }) => [costUsd, callsWithoutPrice])).toEqual({ 'orders clerk': ['0.237', 1], 'orders writer': ['0.000000000001', 0] })
    expect(shown(lines.find(({ key }) => key.by === 'agent' && key.agent === 'clerk')!.lines, ({ costUsd, callsWithoutPrice }) => [costUsd, callsWithoutPrice])).toEqual({ '2026-12-14': ['0.1', 0], '2026-12-15': ['0.137', 1] })
    const one = lines.find(({ key }) => key.by === 'agent' && key.agent === 'writer')!.sums
    // a time is told to 2 percent, and its mean exactly
    expect(one).toMatchObject({ runs: 1, ofRuns: { all: 1, failed: 1, worked: { runs: 1, middle: roughMs(47_300), mean: 47_300, p95: roughMs(47_300) } }, firstWord: { runs: 1, mean: 1_300, middle: roughMs(1_300), p95: roughMs(1_300) } })
    for (const [rough, exact] of [[one.ofRuns!.worked!.p95, 47_300], [one.firstWord!.p95, 1_300]] as const) expect(Math.abs(rough - exact) / exact).toBeLessThan(0.02)
  })

  test('nothing is there yet, and an area that counts nothing', async () => {
    await area.activate(PACKAGE)
    expect(await area.inArea((tx) => sumUse(tx, { days: DECEMBER, beside: null, by: 'agent', then: 'person', saves: [], asks: ALL }))).toBeNull()
    await desk.ready(area.id)
    expect(await ask({ days: DECEMBER, by: 'agent', then: 'person' })).toMatchObject({ total: { costUsd: '0', runs: 0, people: 0, before: null, score: null, firstWord: null, ofRuns: { all: 0, worked: null } }, lines: [] })
  })

  test('a run without a model has its time and costs nothing, and stands in the line of no agent and of no model', async () => {
    await active()
    await end(await area.started({ order: '1' }), { workedMs: 3_000 })
    for (const [by, name] of [['agent', 'orders '], ['model', '/']] as const) {
      const { total, lines } = await ask({ days: DECEMBER, by })
      expect(total).toMatchObject({ runs: 0, costUsd: '0', ofRuns: { all: 1, worked: { middle: 3_000 } } })
      expect(shown(lines, ({ runs, ofRuns }) => [runs, ofRuns!.all])).toEqual({ [name]: [0, 1] })
    }
  })
})

describe('days of the calendar', () => {
  test('a week over New Year, and the 53rd week of a year', async () => {
    await open('2026-12-27T12:00:00.000Z')
    await active()
    // a Sunday, a Monday, the last day of the year, New Year and the Sunday after it
    for (const days of [1, 3, 1, 2, 1]) {
      await spend(await area.started({ order: `n${events}` }))
      await area.clock.advance(days * DAY)
    }
    const { lines } = await ask({ days: { from: '2026-12-21', to: '2027-01-05' }, by: 'week', then: 'day' })
    expect(lines.map(({ key, sums, lines: each }) => [nameOf(key), sums.runs, each.map((one) => nameOf(one.key))])).toEqual([
      ['2026-12-21', 1, ['2026-12-27']], ['2026-12-28', 4, ['2026-12-28', '2026-12-31', '2027-01-01', '2027-01-03']],
    ])
  })

  test('a day begins at midnight of the area, also west of UTC and on the day on which the clocks change', async () => {
    await open('2026-10-31T23:30:00.000Z')
    await world.sql`update areas set time_zone = 'America/Los_Angeles' where id = ${area.id}`
    await active()
    const spent = async (): Promise<void> => {
      const run = await area.started({ order: `n${events}` })
      await spend(run)
      await end(run)
    }
    await spent()
    // half past ten in the evening there, and November already in London
    await area.clock.advance(6 * HOUR)
    await spent()
    // the first of November has 25 hours there: half past eleven at night is the 25th of them
    await area.clock.advance(25 * HOUR)
    await spent()
    const { lines } = await ask({ days: { from: '2026-10-01', to: '2026-11-30' }, by: 'day' })
    expect(shown(lines, ({ runs, calls, ofRuns }) => [runs, calls, ofRuns!.all])).toEqual({ '2026-10-31': [2, 2, 2], '2026-11-01': [1, 1, 1] })
  })
})

describe('people', () => {
  const names = async (days: UseDays = DECEMBER): Promise<unknown> => {
    const { total, lines } = await ask({ days, by: 'person' })
    return { people: total.people, lines: shown(lines, ({ runs, costUsd, ofRuns }) => `${runs} ${costUsd} ${ofRuns!.all}`) }
  }
  const once = async (more: object = PEOPLE, isOver = true): Promise<string> => {
    const run = await area.started({ order: `n${events}` }, more)
    await spend(run)
    if (isOver) await end(run)
    return run
  }

  test('who is not named is named nowhere, and nobody finds later who it was', async () => {
    await active()
    await once()
    await once({ by: { kind: 'person', id: 'tom' } }, false)
    await once({ by: { kind: 'api', id: 'mailbox' } })
    // a person and a program, whether the run is over or goes on
    expect(await names()).toEqual({ people: 2, lines: { 'person mia': '1 0.1 1', 'person tom': '1 0.1 1', 'key mailbox': '1 0.1 1' } })
    rules = { ...rules, byPerson: false }
    await desk.ready(area.id)
    const hidden = { people: null, lines: { people: '2 0.2 2', 'key mailbox': '1 0.1 1' } }
    expect(await names()).toEqual(hidden)
    await Bun.sleep(5)
    rules = { ...rules, byPerson: true }
    await desk.ready(area.id)
    // the runs know it. The report does not say it
    expect(await names()).toEqual(hidden)
    expect(await names({ from: '2026-10-01', to: '2026-12-31' })).toEqual(hidden)
  })

  test('somebody who has left is a number in all of it, also with a run that ends later, and other people stay as they are', async () => {
    await active()
    const open1 = await once(PEOPLE, false)
    await once()
    await once({ by: { kind: 'person', id: 'tom' } })
    await area.inArea((tx) => forgetUsagePerson(tx, 'mia', area.clock.now()))
    await forgetRunsOfLeavers(world.t.store, area.id)
    await forgetRunsOfLeavers(world.t.store, area.id)
    const gone = { people: 2, lines: { 'gone 1': '2 0.2 2', 'person tom': '1 0.1 1' } }
    expect(await names()).toEqual(gone)
    await end(open1)
    expect(await names()).toEqual(gone)
    expect(await world.sql`select count(*)::int as n from run_facts where area_id = ${area.id} and payer = 'mia'`).toEqual([{ n: 0 }] as never)
  })

  test('for whom runs from before were is looked up once, a page at a time, and the same again changes nothing', async () => {
    await active()
    const runs = [await once(), await once(PEOPLE, false), await once({ by: { kind: 'api', id: 'mailbox' } }), await once({})]
    const facts = () => world.sql`select run_id, payer_kind, payer, begins_talk from run_facts where area_id = ${area.id} order by at, run_id`
    const was = JSON.stringify(await facts())
    // as the migration leaves an area with runs
    await world.sql`update run_facts set payer_kind = null, payer = null, begins_talk = null where area_id = ${area.id}`
    await world.sql`insert into run_payers_left (area_id, before_at, before_id) values (${area.id}, 'infinity', '')`
    const seen: string[] = []
    for (;;) {
      const ids = await area.inArea((tx) => listRunsToPay(tx, 3))
      expect(await area.inArea((tx) => payOldRuns(tx, ids))).toEqual([])
      await area.inArea((tx) => notePaid(tx, ids.at(-1) ?? null))
      if (ids.length === 0) break
      seen.push(...ids)
    }
    expect(seen.toSorted()).toEqual(runs.toSorted())
    expect(JSON.stringify(await facts())).toBe(was)
    await area.inArea((tx) => payOldRuns(tx, runs))
    expect(JSON.stringify(await facts())).toBe(was)
    expect(await world.sql`select 1 from run_payers_left where area_id = ${area.id}`).toHaveLength(0)
  })
})
