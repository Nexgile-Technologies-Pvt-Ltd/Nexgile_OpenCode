/**
 * SEE-4 on PostgreSQL through platform-api: the reports of the use over all Runtimes, from what made-up Runtimes told over the signed link. What a report says
 * is held against the sums of the same runs made here by hand; what is missing has its name. Run by `bun run test:platform studio/all-runtimes`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { STUDIO_LINK_USE_OF, type StudioLinkNumber, type StudioLinkPayer, type StudioLinkSteps, type StudioLinkUseDay, type StudioLinkUseLine, type StudioLinkUseOf } from '@nexgile/agent-spec/studio-link'
import { USE_BESIDE, USE_TIMES } from '@nexgile/agent-spec/use-times'
import { STUDIO_USE_APART, STUDIO_USE_BESIDE, STUDIO_USE_BY, STUDIO_USE_COLUMNS, STUDIO_USE_TIMES, StudioUseReport, type StudioUseBy, type StudioUseKey, type StudioUseSums } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { useTable } from '../use-file.ts'
import { allWorld, DAY, type AllWorld, type Program } from './all-world.ts'

setDefaultTimeout(120_000)

let s: AllWorld
beforeAll(async () => {
  s = await allWorld('see4')
}, 120_000)
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.clear()
})
afterAll(async () => {
  await s?.w.deps.studioLink.close()
  await s?.close()
}, 60_000)

/** A run as a Runtime has it, so that every line of a day can be made from it, and every sum of a report. */
interface Run {
  runtime: string
  area: string
  day: string
  package: string
  agents: string[]
  workflow: string
  version: string
  /** With their connection. */
  models: string[]
  centre: string
  who: StudioLinkPayer
  talk: boolean
  failed: boolean
  waited: boolean
  /** Null: it still works. */
  ms: number | null
  first: number | null
  saved: number | null
  /** Of each step: the agent and the model that it was for, both as their place in the lists. Cents of a hundredth. */
  steps: Array<{ agent: number; model: number; cost: number; unpriced: boolean; tokens: number }>
  score: number | null
}
const namesOf = (run: Run, of: StudioLinkUseOf): string[] =>
  of === 'all' ? [''] : of === 'agent' ? run.agents : of === 'workflow' ? [run.workflow] : of === 'release' ? [run.version] : run.models.length > 0 ? [...new Set(run.models.map(modelOf))] : ['']
/** Without the connection, which means nothing in another Runtime. */
const modelOf = (model: string): string => model.slice(model.indexOf('/') + 1)
const stepsFor = (run: Run, of: StudioLinkUseOf, name: string) =>
  run.steps.filter((step) => (of === 'agent' ? run.agents[step.agent] === name : of === 'model' ? modelOf(run.models[step.model]!) === name : true))
const stepsOf = (times: readonly number[]): StudioLinkSteps => {
  const each = Map.groupBy(times, (ms) => ms)
  return { sum: times.reduce((sum, ms) => sum + ms, 0), steps: [...each].map(([ms, all]): [number, number] => [ms, all.length]).toSorted(([a], [b]) => a - b) }
}
const money = (hundredths: number): string => (hundredths / 10_000).toFixed(4)
const numbers = (values: ReadonlyArray<number | null>): number[] => values.filter((one) => one !== null)

/** The lines of a day, as a Runtime makes them. */
function linesOf(runs: readonly Run[], names: boolean): StudioLinkUseLine[] {
  return STUDIO_LINK_USE_OF.flatMap((of) => {
    const parts = runs.flatMap((run) => namesOf(run, of).map((name) => ({ run, name, key: JSON.stringify([name, run.package, run.centre, names ? run.who : null]) })))
    return [...Map.groupBy(parts, ({ key }) => key).values()].map((group): StudioLinkUseLine => {
      const { run: first, name } = group[0]!
      const all = group.map(({ run }) => run)
      const used = all.flatMap((run) => stepsFor(run, of, name))
      const count = (is: (run: Run) => boolean): number => all.filter(is).length
      const tokens = used.reduce((sum, one) => sum + one.tokens, 0)
      const saved = numbers(all.map((run) => run.saved))
      const scores = numbers(all.map((run) => run.score))
      return {
        of, name, package: first.package, costCentre: first.centre, ...(names && { who: first.who }),
        runs: count((run) => stepsFor(run, of, name).length > 0), allRuns: all.length, talks: count((run) => run.talk), failed: count((run) => run.failed), waited: count((run) => run.waited),
        worked: stepsOf(numbers(all.map((run) => run.ms))), firstWord: stepsOf(numbers(all.map((run) => run.first))), savedMinutes: saved.length > 0 ? String(saved.reduce((sum, one) => sum + one, 0)) : null,
        costUsd: money(used.reduce((sum, one) => sum + one.cost, 0)), calls: used.length, callsWithoutPrice: used.filter((one) => one.unpriced).length,
        tokensIn: tokens * 3, tokensCached: tokens, tokensOut: tokens * 2, tokensThinking: null, judged: scores.length, scoreSum: scores.length > 0 ? String(scores.reduce((sum, one) => sum + one, 0)) : null,
      }
    })
  })
}

type Tells = 'no' | 'numbers' | 'people'
interface AreaSaid {
  id: string
  use: Tells
}
async function say(program: Program, areas: readonly AreaSaid[], keepsBack: readonly StudioLinkNumber[] = []): Promise<void> {
  program.has(...areas.map(({ id }) => ({ id })))
  await program.news()
  expect((await program.now(areas, keepsBack)).status).toBe(200)
}
async function tell(program: Program, days: readonly StudioLinkUseDay[]): Promise<unknown> {
  const sent = await program.send('POST', '/use', JSON.stringify({ days }))
  expect(sent.status, JSON.stringify(sent.body)).toBe(200)
  return sent.body
}
/** Every day of these areas, also the empty ones. */
async function tellRuns(program: Program, runs: readonly Run[], areas: ReadonlyArray<{ id: string; tells: 'numbers' | 'people' }>, days: readonly string[]): Promise<void> {
  const told = areas.flatMap(({ id: area, tells }) => days.map((day): StudioLinkUseDay => ({ day, area, tells, keptBack: [], lines: linesOf(runs.filter((run) => run.area === area && run.day === day), tells === 'people') })))
  for (let at = 0; at < told.length; at += 40) await tell(program, told.slice(at, at + 40))
}

const read = async (query: string, who: Person = s.c.members.A.owner): Promise<StudioUseReport> => StudioUseReport.parse(await s.ok(who, 'GET', `/all-runtimes/use?${query}`))
const file = (query: string, who: Person = s.c.members.A.owner) => s.call(who, 'GET', `/all-runtimes/use/file?${query}`)

let seed = 11
const random = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below
const one = <T>(of: readonly T[]): T => of[random(of.length)]!
const PEOPLE: readonly StudioLinkPayer[] = [
  { kind: 'person', id: 'u-1', name: 'Kim Reyes', email: 'kim@acme.test' }, { kind: 'person', id: 'u-2', name: 'Noa Brandt', email: 'Noa@acme.test' }, { kind: 'person', id: 'u-3', name: 'Sam', email: null },
  { kind: 'key', id: 'k-1', name: 'Invoices' }, { kind: 'gone', id: '4' }, { kind: 'nobody', id: '' },
]
function runsBy(runtime: string, areas: readonly string[], days: readonly string[], most: number): Run[] {
  return days.flatMap((day) => areas.flatMap((area) => Array.from({ length: random(most + 1) }, (): Run => {
    const agents = [...new Set([one(['refunds', 'letters', '']), one(['refunds', 'letters', 'checks'])])]
    const models = random(6) === 0 ? [] : [...new Set([one(['main/model-1', 'spare/model-1', 'main/model-2']), one(['main/model-1', 'main/model-2'])])]
    const steps = models.length === 0 ? [] : Array.from({ length: 1 + random(4) }, () => ({ agent: random(agents.length), model: random(models.length), cost: random(90_000), unpriced: random(9) === 0, tokens: random(5_000) }))
    return {
      runtime, area, day, package: one(['claims', 'mail']), agents, workflow: one(['decide', 'answer']), version: one(['1.0.0', '1.1.0']), models, centre: one(['', '4711', '4712']), who: one(PEOPLE), talk: random(3) === 0,
      failed: random(8) === 0, waited: random(5) === 0, ms: random(12) === 0 ? null : random(90) * 1_000, first: random(3) === 0 ? random(40) * 100 : null, saved: random(2) === 0 ? random(30) : null, steps, score: random(4) === 0 ? 1 + random(5) : null,
    }
  })))
}

/** What a run belongs to in a report: it can be in two lines. */
function textsOf(run: Run, by: StudioUseBy, unitOf: (runtime: string) => string): string[] {
  const { package: named } = run
  switch (by) {
    case 'runtime': return [run.runtime]
    case 'area': return [`${run.runtime}/${run.area}`]
    case 'unit': return [unitOf(run.runtime)]
    case 'package': return [named]
    case 'agent': return run.agents.map((agent) => `${named}/${agent}`)
    case 'workflow': return [`${named}/${run.workflow}`]
    case 'release': return [`${named}/${run.version}`]
    case 'model': return namesOf(run, 'model')
    case 'person': return [run.who.kind === 'nobody' ? 'nobody' : run.who.email?.toLowerCase() ?? `${run.who.kind} ${run.who.name ?? ''} ${run.runtime} ${run.who.kind === 'person' ? '' : run.area}`]
    case 'cost_centre': return [run.centre]
    case 'day': return [run.day]
    case 'week': return [new Date(Date.parse(run.day) - ((new Date(run.day).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10)]
    case 'month': return [run.day.slice(0, 7)]
  }
}
function textOf(key: StudioUseKey): string {
  switch (key.by) {
    case 'runtime': return key.name
    case 'area': return `${key.runtime.name}/${key.area}`
    case 'unit': return key.unit?.name ?? ''
    case 'package': return key.package
    case 'agent': return `${key.package}/${key.agent}`
    case 'workflow': return `${key.package}/${key.workflow}`
    case 'release': return `${key.package}/${key.version}`
    case 'model': return String(key.model)
    // two people without an email address, in two Runtimes, have the same name
    case 'person': return key.kind === 'nobody' ? 'nobody' : (key.email?.toLowerCase() ?? `${key.kind} ${key.name ?? ''}`)
    case 'cost_centre': return String(key.costCentre)
    default: return key.at
  }
}
const isApart = (by: StudioUseBy | null): by is 'agent' | 'model' => by === 'agent' || by === 'model'

/** The sums of these runs. `apart`: only what was used for this agent or by this model. */
function sumsOf(runs: readonly Run[], apart: { of: 'agent' | 'model'; text: string } | null): Omit<StudioUseSums, 'before'> {
  const used = runs.flatMap((run) => run.steps.filter((step) => apart === null || (apart.of === 'agent' ? `${run.package}/${run.agents[step.agent]}` : modelOf(run.models[step.model]!)) === apart.text).map((step) => ({ run, step })))
  const count = (is: (run: Run) => boolean): number => runs.filter(is).length
  const tokens = used.reduce((sum, { step }) => sum + step.tokens, 0)
  const times = (values: readonly number[]) => {
    const all = values.toSorted((a, b) => a - b)
    const at = (part: number): number => all[Math.ceil(all.length * part) - 1]!
    return all.length === 0 ? null : { runs: all.length, middle: at(0.5), mean: Math.round(all.reduce((sum, ms) => sum + ms, 0) / all.length), p95: at(0.95) }
  }
  const [saved, scores] = [numbers(runs.map((run) => run.saved)), numbers(runs.map((run) => run.score))]
  return {
    runs: new Set(used.map(({ run }) => run)).size, allRuns: runs.length, talks: count((run) => run.talk), failed: count((run) => run.failed), waited: count((run) => run.waited),
    people: new Set(used.filter(({ run }) => run.who.kind === 'person' || run.who.kind === 'gone').map(({ run }) => textsOf(run, 'person', () => '')[0])).size,
    worked: times(numbers(runs.map((run) => run.ms))), firstWord: times(numbers(runs.map((run) => run.first))), savedMinutes: saved.length > 0 ? String(saved.reduce((sum, ms) => sum + ms, 0)) : null,
    costUsd: String(Number(money(used.reduce((sum, { step }) => sum + step.cost, 0)))), calls: used.length, callsWithoutPrice: used.filter(({ step }) => step.unpriced).length,
    tokensIn: tokens * 3, tokensCached: tokens, tokensOut: tokens * 2, tokensThinking: null,
    score: scores.length > 0 ? { judged: scores.length, mean: Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 100) / 100 } : null,
  }
}
const withoutBefore = ({ before: _, ...sums }: StudioUseSums): Omit<StudioUseSums, 'before'> => sums

describe('the numbers', () => {
  test('of any days and any two groupings are those of the same runs summed by hand, over all Runtimes, areas and units', async () => {
    const unit = await s.unit('Plants')
    const [north, south] = [await s.connect('North', [{ id: 'finance' }, { id: 'sales' }], unit), await s.connect('South', [{ id: 'finance' }])]
    const all = Array.from({ length: 75 }, (_, ago) => s.day(-ago))
    const runs = [...runsBy('North', ['finance', 'sales'], all, 3), ...runsBy('South', ['finance'], all, 4)]
    for (const [program, areas] of [[north, ['finance', 'sales']], [south, ['finance']]] as const) {
      await say(program, areas.map((id) => ({ id, use: 'people' })))
      await tellRuns(program, runs.filter(({ runtime }) => runtime === (program === north ? 'North' : 'South')), areas.map((id) => ({ id, tells: 'people' })), all)
    }
    const unitOf = (runtime: string): string => (runtime === 'North' ? 'Plants' : '')
    let compared = 0
    for (let round = 0; round < 60; round++) {
      const by = STUDIO_USE_BY[round % STUDIO_USE_BY.length]!
      const thens = STUDIO_USE_BY.filter((then) => then !== by && !(STUDIO_USE_APART.includes(by) && STUDIO_USE_APART.includes(then)))
      const then = random(4) === 0 ? null : one(thens)
      const length = 1 + random(36)
      const last = random(36)
      const [from, to] = [s.day(-last - length + 1), s.day(-last)]
      const question = `from=${from}&to=${to}&by=${by}${then ? `&then=${then}` : ''}`
      const report = await read(question)
      const within = (first: string, end: string): Run[] => runs.filter(({ day }) => day >= first && day <= end)
      expect(report.days, question).toEqual({ from, to })
      expect(withoutBefore(report.total), question).toEqual(sumsOf(within(from, to), null))
      const beside = report.beside!
      expect((Date.parse(from) - Date.parse(beside.to)) / DAY, question).toBe(1)
      const past = sumsOf(within(beside.from, beside.to), null)
      expect(report.total.before, question).toEqual({ runs: past.runs, costUsd: past.costUsd })

      /** What stands in these lines, by hand. People of one name are taken together here, as the texts of the keys do. */
      const groups = (some: readonly Run[], kind: StudioUseBy) => Map.groupBy(some.flatMap((run) => textsOf(run, kind, unitOf).map((text) => ({ run, text }))), ({ text }) => text)
      const outer = groups(within(from, to), by)
      expect(report.lines.length, question).toBe(outer.size)
      if (by === 'person') continue
      for (const line of report.lines) {
        const text = textOf(line.key)
        const own = outer.get(text)!.map(({ run }) => run)
        expect(withoutBefore(line.sums), `${question} ${text}`).toEqual(sumsOf(own, isApart(by) ? { of: by, text } : null))
        compared++
        if (!then) continue
        const inner = groups(own, then)
        expect(line.lines.length, `${question} ${text}`).toBe(inner.size)
        if (then === 'person') continue
        for (const { key, sums } of line.lines) {
          const second = textOf(key)
          const apart = isApart(by) ? { of: by, text } : isApart(then) ? { of: then, text: second } : null
          expect(withoutBefore(sums), `${question} ${text} ${second}`).toEqual(sumsOf(inner.get(second)!.map(({ run }) => run), apart))
          compared++
        }
      }
    }
    expect(compared).toBeGreaterThan(500)
  })
})

const TODAY_RUN = { workflow: 'decide', version: '1.0.0', models: ['main/model-1'], agents: ['refunds'], centre: '', who: PEOPLE[0]!, talk: false, failed: false, waited: false, ms: 1_000, first: null, saved: null, score: null }
/** A run that cost so many ten-thousandths of a dollar. */
const run = (more: Partial<Run> & Pick<Run, 'runtime'>, cost = 10_000): Run =>
  ({ ...TODAY_RUN, area: 'finance', day: s.day(), package: 'claims', steps: [{ agent: 0, model: 0, cost, unpriced: false, tokens: 100 }], ...more })
const linesSaid = (report: StudioUseReport): Array<[string, string | null, number | null]> => report.lines.map(({ key, sums }) => [textOf(key), sums.costUsd, sums.allRuns])

describe('what is not told', () => {
  test('an area that lets Studio know nothing, a Runtime from before and what is kept back are named, and the whole stays whole', async () => {
    const [north, old, shy] = [await s.connect('North', [{ id: 'finance' }]), await s.connect('Old', [{ id: 'finance' }]), await s.connect('Shy', [{ id: 'finance' }, { id: 'sales' }])]
    const day = (area: string, costUsd: string) => ({ day: s.day(), area, package: 'claims', started: 4, done: 3, failed: 1, costUsd })
    for (const [program, lines] of [[north, [day('finance', '9.00')]], [old, [day('finance', '2.50')]], [shy, [day('finance', '1.00'), day('sales', '0.25')]]] as const) {
      expect((await program.numbers(...lines)).status).toBe(200)
    }
    await say(north, [{ id: 'finance', use: 'people' }])
    await tellRuns(north, [run({ runtime: 'North' }), run({ runtime: 'North', who: PEOPLE[1]! }, 5_000)], [{ id: 'finance', tells: 'people' }], [s.day()])
    await old.now([{ id: 'finance' }])
    await say(shy, [{ id: 'finance', use: 'numbers' }, { id: 'sales', use: 'no' }], ['quality'])
    await tellRuns(shy, [run({ runtime: 'Shy', score: 4 }, 30_000)], [{ id: 'finance', tells: 'numbers' }], [s.day()])

    // what was told as use counts in place of the numbers that every Runtime tells, and is not added to them
    const byArea = await read('time=today&by=area')
    expect(linesSaid(byArea)).toEqual([['Shy/finance', '3', 1], ['Old/finance', '2.5', 4], ['North/finance', '1.5', 2], ['Shy/sales', '0.25', 4]])
    expect([byArea.total.costUsd, byArea.total.allRuns, byArea.total.failed, byArea.total.talks]).toEqual(['7.25', 11, 2, 0])
    // of these, nobody knows how many people there were
    expect(byArea.lines.map(({ sums }) => sums.people)).toEqual([null, null, 2, null])
    expect(byArea.total.people).toBeNull()
    expect(byArea.lines.find(({ key }) => textOf(key) === 'Old/finance')!.sums).toMatchObject({ talks: null, tokensIn: null, worked: null, calls: null })
    // what is not told has a line of its own, so the lines are the whole here too
    const byAgent = await read('time=today&by=agent')
    expect(linesSaid(byAgent)).toEqual([['claims/refunds', '4.5', 3], ['claims/null', '2.75', 8]])
    expect(linesSaid(await read('time=today&by=model'))).toEqual([['model-1', '4.5', 3], ['null', '2.75', 8]])
    expect(linesSaid(await read('time=today&by=cost_centre'))).toEqual([['', '4.5', 3], ['null', '2.75', 8]])
    const byPerson = await read('time=today&by=person')
    expect(byPerson.lines.map(({ key, sums }) => [key.by === 'person' && [key.kind, key.name, key.email], sums.costUsd])).toEqual([[['not_told', null, null], '5.75'], [['person', 'Kim Reyes', 'kim@acme.test'], '1'], [['person', 'Noa Brandt', 'Noa@acme.test'], '0.5']])

    expect(byArea.tellsLess.map(({ runtime, area, tells, keepsBack }) => [runtime.name, area, tells, keepsBack]).toSorted()).toEqual([['Old', 'finance', 'old', []], ['Shy', 'finance', 'numbers', ['quality']], ['Shy', 'sales', 'no', ['quality']]])
    expect(byArea.holes).toEqual([])
  })

  test('a Runtime that keeps back the names of its agents has its cost in the line that says so', async () => {
    const shy = await s.connect('Shy', [{ id: 'finance' }])
    await say(shy, [{ id: 'finance', use: 'numbers' }])
    const told = linesOf([run({ runtime: 'Shy' })], false).filter(({ of }) => of !== 'agent')
    await tell(shy, [{ day: s.day(), area: 'finance', tells: 'numbers', keptBack: ['agents'], lines: told }])
    expect(linesSaid(await read('time=today&by=agent'))).toEqual([['claims/null', '1', 1]])
    expect(linesSaid(await read('time=today&by=workflow'))).toEqual([['claims/decide', '1', 1]])
  })

  test('a silent Runtime is named with the day since when nothing came, and only where the report has such days', async () => {
    const [north, south] = [await s.connect('North', [{ id: 'finance' }]), await s.connect('South', [{ id: 'finance' }])]
    for (const program of [north, south]) await say(program, [{ id: 'finance', use: 'numbers' }])
    const lastHeard = s.day(-7)
    await tellRuns(south, [run({ runtime: 'South', day: lastHeard })], [{ id: 'finance', tells: 'numbers' }], [lastHeard])
    await s.w.t.admin`update studio_runtimes set last_seen_at = ${new Date(s.w.clock.now - 7 * DAY)} where org_id = ${s.A} and name = 'South'`
    await north.news()
    const report = await read('time=30_days&by=runtime')
    expect(report.holes).toEqual([{ runtime: { id: expect.any(String), name: 'South' }, heardAt: expect.any(String), isTakenBack: false, from: lastHeard }])
    expect(linesSaid(report)).toEqual([['South', '1', 1]])
    // these days were over when it was heard last
    expect((await read(`from=${s.day(-20)}&to=${s.day(-10)}&by=runtime`)).holes).toEqual([])
    // it is back, and tells what it did in the meantime
    await south.news()
    await tellRuns(south, [run({ runtime: 'South', day: s.day(-3) }, 20_000)], [{ id: 'finance', tells: 'numbers' }], [s.day(-3)])
    const back = await read('time=30_days&by=runtime')
    expect([back.holes, linesSaid(back)]).toEqual([[], [['South', '3', 2]]])
  })
})

describe('who and where', () => {
  test('one person with one address in two Runtimes is one person, and a program or somebody who left is one of each area', async () => {
    const [north, south] = [await s.connect('North', [{ id: 'finance' }]), await s.connect('South', [{ id: 'finance' }])]
    for (const [name, program] of [['North', north], ['South', south]] as const) {
      await say(program, [{ id: 'finance', use: 'people' }])
      // the ids of people are those of each Runtime
      const kim = { ...PEOPLE[0]!, id: `${name}-7`, email: name === 'North' ? 'kim@acme.test' : 'Kim@Acme.test' }
      await tellRuns(program, [run({ runtime: name, who: kim }), run({ runtime: name, who: PEOPLE[3]! }), run({ runtime: name, who: PEOPLE[4]! })], [{ id: 'finance', tells: 'people' }], [s.day()])
    }
    const report = await read('time=today&by=person&then=runtime')
    expect(report.lines.map(({ key, sums, lines }) => [key.by === 'person' && key.kind, sums.allRuns, lines.length])).toEqual([['person', 2, 2], ['gone', 1, 1], ['gone', 1, 1], ['key', 1, 1], ['key', 1, 1]])
    // a program is nobody
    expect(report.total.people).toBe(3)
  })

  test('only an Owner and an Admin have a report by person, and nobody else gets a name or an address in any way', async () => {
    const north = await s.connect('North', [{ id: 'finance' }])
    await say(north, [{ id: 'finance', use: 'people' }])
    await tellRuns(north, [run({ runtime: 'North' })], [{ id: 'finance', tells: 'people' }], [s.day()])
    const { owner, admin, editor, viewer } = s.c.members.A
    for (const who of [owner, admin]) expect((await read('by=person', who)).seesPeople).toBe(true)
    for (const who of [editor, viewer]) {
      for (const query of ['by=person', 'by=agent&then=person']) {
        for (const rest of ['use', 'use/file']) {
          const res = await s.call(who, 'GET', `/all-runtimes/${rest}?${query}`)
          expect([res.status, res.text]).toEqual([403, expect.stringContaining('people')])
        }
      }
      const report = await read('by=agent&then=runtime', who)
      expect([report.seesPeople, report.total.people]).toEqual([false, 1])
      expect(JSON.stringify(report)).not.toMatch(/kim/i)
      expect((await file('by=agent', who)).text).not.toMatch(/kim/i)
    }
  })

  test('a package of a project that is shut to somebody is in no line and in no sum of theirs', async () => {
    const { owner, editor, viewer } = s.c.members.A
    const secret = await s.agents('Secret plan', ['planner'], editor)
    await s.sign(secret, '1.0.0')
    await s.shut(secret.id)
    const north = await s.connect('North', [{ id: 'finance' }])
    await say(north, [{ id: 'finance', use: 'numbers' }])
    await tellRuns(north, [run({ runtime: 'North' }), run({ runtime: 'North', package: secret.package }, 70_000)], [{ id: 'finance', tells: 'numbers' }], [s.day()])
    expect((await read('time=today&by=package', owner)).total.costUsd).toBe('8')
    const seen = await read('time=today&by=package&then=agent', viewer)
    expect([seen.total.costUsd, seen.total.allRuns, seen.lines.length]).toEqual(['1', 1, 1])
    expect(JSON.stringify(seen)).not.toContain(secret.package)
    expect((await file('time=today&by=package', viewer)).text).not.toContain(secret.package)
  })

  test('another organisation reads its own report, which is empty', async () => {
    const north = await s.connect('North', [{ id: 'finance' }])
    await say(north, [{ id: 'finance', use: 'numbers' }])
    await tellRuns(north, [run({ runtime: 'North' })], [{ id: 'finance', tells: 'numbers' }], [s.day()])
    expect((await s.call(s.c.members.B.owner, 'GET', '/all-runtimes/use')).status).toBe(404)
  })
})

describe('what Studio forgets', () => {
  test('an area that lets Studio know less is forgotten at once: the names, and then everything', async () => {
    const north = await s.connect('North', [{ id: 'finance' }])
    await say(north, [{ id: 'finance', use: 'people' }])
    const days = [{ id: 'finance', tells: 'people' }] as const
    await tellRuns(north, [run({ runtime: 'North' }), run({ runtime: 'North', day: s.day(-200) })], days, [s.day(), s.day(-200)])
    expect((await read('time=12_months&by=person')).lines.map(({ key }) => textOf(key))).toEqual(['kim@acme.test'])
    await say(north, [{ id: 'finance', use: 'numbers' }])
    expect((await read('time=12_months&by=person')).lines.map(({ key, sums }) => [textOf(key), sums.allRuns])).toEqual([['not_told ', 2]])
    // a day that was on its way with names loses them
    await tellRuns(north, [run({ runtime: 'North' })], days, [s.day()])
    expect(await s.w.t.admin`select who_key from studio_runtime_use where org_id = ${s.A} and (who_key is not null or who_name is not null or who_email is not null)`).toEqual([] as never)
    await say(north, [{ id: 'finance', use: 'no' }])
    expect(await s.w.t.admin`select 1 from studio_runtime_use where org_id = ${s.A}`).toEqual([] as never)
    // and nothing more is taken from it
    await tellRuns(north, [run({ runtime: 'North' })], days, [s.day()])
    expect((await read('time=today&by=runtime')).lines).toEqual([])
  })
})

describe('the questions', () => {
  test('the times with a name and what stands beside them are those of the Runtime', () => {
    expect([...STUDIO_USE_TIMES].toSorted()).toEqual([...USE_TIMES].toSorted())
    expect(STUDIO_USE_BESIDE.map(String).toSorted()).toEqual(['nothing', ...USE_BESIDE].map(String).toSorted())
  })

  test('a time with a name goes by the zone of the organisation', async () => {
    const at = s.w.clock.now
    try {
      // 03:30 on the first of January in UTC is still the last evening of the year on Hawaii
      s.w.clock.now = Date.parse('2027-01-01T03:30:00Z')
      expect((await read('time=this_month&by=day')).days).toEqual({ from: '2027-01-01', to: '2027-01-01' })
      await s.w.t.admin`update organizations set settings = jsonb_set(settings, '{timeZone}', '"Pacific/Honolulu"') where id = ${s.A}`
      const report = await read('time=this_month&by=day')
      expect([report.days, report.beside]).toEqual([{ from: '2026-12-01', to: '2026-12-31' }, { from: '2026-11-01', to: '2026-11-30' }])
      expect((await read('time=90_days&beside=year_ago')).beside).toBeNull()
      expect((await read('time=today&beside=nothing')).beside).toBeNull()
    } finally {
      s.w.clock.now = at
      await s.w.t.admin`update organizations set settings = settings - 'timeZone' where id = ${s.A}`
    }
  })

  test('what cannot be asked is refused with its reason', async () => {
    for (const [query, says] of [
      ['from=2026-12-01', 'to'], ['to=2026-12-01', 'from'], ['time=today&from=2026-12-01&to=2026-12-02', 'time'], ['from=2026-12-02&to=2026-12-01', 'last day'], ['from=2020-01-01&to=2026-12-01', 'at most'], ['from=2026-02-30&to=2026-03-01', 'from'],
      ['time=ever', 'time'], ['by=mood', 'by'], ['by=agent&then=agent', 'same'], ['by=agent&then=model', 'two of them'],
    ]) {
      for (const rest of ['use', 'use/file']) {
        const res = await s.call(s.c.members.A.owner, 'GET', `/all-runtimes/${rest}?${query}`)
        expect([query, res.status, res.text]).toEqual([query, 400, expect.stringContaining(says!)])
      }
    }
    expect((await file('columns=runs,mood')).status).toBe(400)
  })
})

describe('the files', () => {
  test('for a program: names that never change, one row for each of the finest lines, and the whole when somebody adds them up', async () => {
    const north = await s.connect('=North, "one"', [{ id: 'finance' }])
    await say(north, [{ id: 'finance', use: 'numbers' }])
    await tellRuns(north, [run({ runtime: 'n', centre: '=1+1', ms: 1_500, score: 4 }, 12_345), run({ runtime: 'n', centre: '10.12', failed: true }, 1)], [{ id: 'finance', tells: 'numbers' }], [s.day()])
    const res = await file('time=today&by=runtime&then=cost_centre')
    expect([res.status, res.headers.get('content-type'), res.headers.get('cache-control')]).toEqual([200, 'text/csv; charset=utf-8', 'private, no-store'])
    expect(res.headers.get('content-disposition')).toMatch(new RegExp(`''[a-z0-9-]+-use-${s.day()}-${s.day()}\\.csv$`))
    const day = s.day()
    expect(res.text.split('\r\n')).toEqual([
      'from,to,runtime,cost_centre,runs,model_calls,model_calls_without_price,tokens_in,tokens_cached,tokens_out,tokens_thinking,cost_usd,people,all_runs,conversations,runs_failed,runs_waited,middle_ms,average_ms,p95_ms,first_word_ms,score,saved_minutes',
      `${day},${day},"'=North, ""one""",'=1+1,1,1,0,300,100,200,,1.2345,,1,0,0,0,1500,1500,1500,,4.00,`, `${day},${day},"'=North, ""one""",10.12,1,1,0,300,100,200,,0.0001,,1,0,1,0,1000,1000,1000,,,`, '',
    ])
    const [recorded] = await s.w.t.admin`select details from audit_events where org_id = ${s.A} and action = 'studio.use.exported' order by occurred_at desc limit 1` as Array<{ details: unknown }>
    expect(recorded!.details).toEqual({ from: day, to: day, by: 'runtime', then: 'cost_centre', as: 'csv', lines: 2 })
  })

  test('for a person: the columns that they have chosen, in words, with the numbers of their spreadsheet, and as a workbook', async () => {
    const north = await s.connect('North', [{ id: 'finance' }])
    await say(north, [{ id: 'finance', use: 'numbers' }])
    await tellRuns(north, [run({ runtime: 'n', ms: 1_500 }, 12_345), run({ runtime: 'n', failed: true, day: s.day(-1) }, 5_000)], [{ id: 'finance', tells: 'numbers' }], [s.day(), s.day(-1)])
    const german = (await file('time=today&by=release&separator=semicolon&columns=cost,failed,middle_time')).text.split('\r\n')
    const before = s.day(-1)
    expect(german.slice(0, 2)).toEqual([
      `\uFEFFFrom;Until;Package of the release;Release;Cost in USD;"Cost in USD, ${before} – ${before}";Failed in %;Middle time in seconds`, `${s.day()};${s.day()};claims;'1.0.0;"1,2345";"0,5";0;"1,5"`,
    ])
    const book = await s.w.fetch(`http://localhost:8080/api/v1/orgs/${s.A}/studio/all-runtimes/use/file?time=today&by=release&as=xlsx&columns=cost`, { headers: { cookie: s.c.members.A.owner.cookie } })
    expect(book.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(book.headers.get('content-disposition')).toContain('.xlsx')
    const sheet = new TextDecoder().decode(unzipSync(new Uint8Array(await book.arrayBuffer()))['xl/worksheets/sheet1.xml'])
    expect(sheet).toContain('Cost in USD')
    // a number is a number there, so that it can be added up
    expect(sheet).toContain('<v>1.2345</v>')
    // and a day is a day, so that it can be put in order and into groups
    const nth = Date.parse(s.day()) / 86_400_000 + 25_569
    expect(sheet).toContain(`<c r="A2" s="8"><v>${nth}</v></c><c r="B2" s="8"><v>${nth}</v></c>`)
  })

  test('every column has a word of its own and a cell', async () => {
    const report = await read('time=today&by=runtime')
    const { heads } = useTable(report, STUDIO_USE_COLUMNS)
    expect(new Set(heads).size).toBe(STUDIO_USE_COLUMNS.length + 5)
    expect(heads.join()).not.toContain('studio.use')
  })
})

describe('the switch', () => {
  test('without it there is no report and no file', async () => {
    const isEnabled = s.w.deps.flags.isEnabled.bind(s.w.deps.flags)
    s.w.deps.flags.isEnabled = ((key: string, of: never) => (key === 'studio.gaps.obs' ? false : isEnabled(key as never, of))) as typeof isEnabled
    try {
      for (const rest of ['use', 'use/file']) expect((await s.call(s.c.members.A.owner, 'GET', `/all-runtimes/${rest}`)).status).toBe(403)
    } finally {
      s.w.deps.flags.isEnabled = isEnabled
    }
  })
})
