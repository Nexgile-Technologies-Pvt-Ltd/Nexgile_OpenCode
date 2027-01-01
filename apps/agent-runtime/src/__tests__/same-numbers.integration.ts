/**
 * The same question has the same answer wherever somebody asks it (#2215): what agents cost and how many runs they had, on every page, in every file and for
 * Studio. One area with runs of every kind, and all places that show such a number side by side. Where two of them may differ, the test says why, and so
 * does the page.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Actor, RunEvent } from '@nexgile/agent-runtime/contracts'
import { getRelease, getRun, listUntoldAgentDays, listUntoldDays } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker, wordsOf } from './helpdesk.ts'
import { MovedClock } from './quality-world.ts'
import { addEvents, recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
const clock = new MovedClock()
/** What each answer of the made-up model costs. */
const COST = 0.003_75
const PARTS = `    usage:
      costCentres: [{ id: "4100", title: Service }]
      costCentre: "4100"
    budgets:
      all: { for: area, per: month, money: "1000", atEnd: warn }
      desk: { for: agent, package: helpdesk, agent: refunds, per: month, money: "1000", atEnd: warn }
    content:
      topics: [{ name: Law, about: A question about the law., places: [input], then: note }]
`
const settings = (text: string): string =>
  world.settings(text).replace('    features: [chat]\n', `    features: [chat, settings, usage, budgets, runs]\n${PARTS}`)
    .replace('finance: { main: ', 'finance: { judge: { connection: own, model: judge, prices: { input: "3.00", output: "15.00" } }, main: ')
/** Whether the text of somebody is about the law. It is no call of an agent. */
const isCheck = (told: string): boolean => told.includes('You sort texts by their subject')

let t: TestInstallation
let program: Program
let ada: TestCaller
let mia: TestCaller

const at = (path: string) => `/api/v1/areas/finance${path}`
async function get(path: string, who = ada): Promise<any> {
  const { status, body } = await call(program, who, 'GET', at(path))
  expect([path, status, status === 200 ? null : body]).toEqual([path, 200, null])
  return body
}
const on = (time: string): void => clock.goTo(new Date(time))
const sumOf = (numbers: ReadonlyArray<string | number | null>): number => numbers.reduce<number>((sum, one) => sum + Number(one ?? 0), 0)

const agent: Actor = { kind: 'agent', id: 'refunds' }
const began: RunEvent = { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'p' }, input: { customer: 'Ada Example' } }
const ended = (result: 'done' | 'failed' | 'canceled'): RunEvent => ({ type: 'run.finished', v: 1, result, output: null, problem: null, costUsd: '0' })
const asks = (costUsd: string | null): [Actor, RunEvent] =>
  [agent, { type: 'model.called', v: 1, step: 'read', role: 'reasoning', model: { connection: 'own', model: 'made-up', version: null }, usage: { input: 1000, output: 50, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd, failure: null }]

const DAYS = 'from=2026-11-01&to=2026-11-30'
/** What the runs cost on each day on which an agent asked a model, and how many of them did. */
const TRUTH = [
  { day: '2026-11-03', costUsd: 2 * COST, runs: 2, calls: 2 },
  // less than a cent, a failed one, one inside another one, a canceled one, and one for a test
  { day: '2026-11-04', costUsd: 0.000_000_8 + 0.1 + 0.2 + 0.03 + 0.07 + 0.5, runs: 6, calls: 8 },
  // over midnight in Berlin
  { day: '2026-11-05', costUsd: 0.01, runs: 1, calls: 1 },
  { day: '2026-11-06', costUsd: 0.02, runs: 1, calls: 1 },
]
const WHOLE = sumOf(TRUTH.map(({ costUsd }) => costUsd))
/** The run over midnight is in two days and is one run. */
const RUNS = sumOf(TRUTH.map(({ runs }) => runs)) - 1
const CALLS = sumOf(TRUTH.map(({ calls }) => calls))
const OF_TESTS = 0.5

beforeAll(async () => {
  on('2026-11-02T09:00:00Z')
  t = await createInstallation(settings)
  program = await t.start({ fetch: world.fetch, clock })
  world.script = ({ told }) => (isCheck(told) ? '{"subjects": []}' : 'Good morning.')
  const release = { id: await helpdeskIn(program), package: 'helpdesk' }
  const far = { endsAt: new Date('2027-08-01T00:00:00Z') }
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] }, far)
  mia = await addPerson(program, 'Mia', { finance: ['employee'] }, far)
  await until('the area is counted', async () => (await call(program, ada, 'GET', at('/usage'))).status === 200)

  // a conversation with two messages
  on('2026-11-03T09:00:00Z')
  const talker = new Talker(() => program, mia)
  const talk = await talker.begin('What about my invoice?')
  expect(wordsOf(await talker.answer(talk))).toBe('Good morning.')
  expect(wordsOf(await talker.answer(await talker.send(talk, 'And the other one?')))).toBe('Good morning.')

  on('2026-11-04T09:00:00Z')
  const startedBy = { kind: 'person', id: mia.id } as const
  const over = (events: ReadonlyArray<RunEvent | [Actor, RunEvent]>, more: object = {}) => recordedRun(program, { startedBy, release, events: [began, ...events], ...more })
  await over([asks('0.0000004'), asks('0.0000004'), asks(null), ended('done')])
  await over([asks('0.1'), ended('failed')], { end: 'failed' })
  const outer = await over([asks('0.2'), ended('done')])
  await over([asks('0.03'), ended('done')], { parentRunId: outer, subject: 'a part of it' })
  await over([asks('0.07'), ended('canceled')])
  await over([ended('done')])
  const begin = async () => {
    const runId = await recordedRun(program, { startedBy, release, events: [], isOver: false })
    const { caseId } = (await program.runtime.store.inArea('finance', (tx) => getRun(tx, runId)))!
    const { digest } = (await program.runtime.store.inArea('finance', (tx) => getRelease(tx, release.id)))!
    return { areaId: 'finance', runId, caseId, releaseDigest: digest }
  }
  const trial = await begin()
  await t.owner`update runs set is_test = true where id = ${trial.runId}`
  await addEvents(program, trial, [began, asks('0.5'), ended('done')])
  on('2026-11-05T22:30:00Z')
  const night = await begin()
  await addEvents(program, night, [began, asks('0.01')])
  on('2026-11-05T23:30:00Z')
  await addEvents(program, night, [asks('0.02'), ended('done')])
  on('2026-11-06T09:00:00Z')
  await until('Studio would hear all of it', async () => (await t.owner`select count(*)::int as n from unsent_events where receiver = 'studio'`)[0].n === 0)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

/** The numbers of each place for all of these days. */
interface Said { costUsd: string; runs?: number; calls?: number }
const close = (said: number | string, truth: number, place: string): void => expect([place, Number(said).toFixed(9)]).toEqual([place, truth.toFixed(9)])

describe('what the runs of an area cost', () => {
  test('is the same in every place that says it for all of these days', async () => {
    const places: Record<string, Said> = {
      'the page Cost': (await get(`/costs?${DAYS}`)).total,
      'the use of a month': (await get('/usage?month=2026-11')).total,
      'the use of any days': (await get(`/usage/report?${DAYS}`)).total,
      'the list of the runs': { ...(await get(`/runs/numbers?${DAYS}&model=*`)), calls: undefined },
    }
    for (const [place, { costUsd, runs, calls }] of Object.entries(places)) {
      close(costUsd, WHOLE, place)
      expect([place, runs]).toEqual([place, RUNS])
      if (calls !== undefined) expect([place, calls]).toEqual([place, CALLS])
    }
    // one of them asked no model, so it cost nothing, and only the list of the runs has it
    expect(await get(`/runs/numbers?${DAYS}`)).toMatchObject({ runs: RUNS + 1, costUsd: places['the list of the runs']!.costUsd })
    // a limit counts a call without a price with that of the dearest model, and says how much of it that is
    const { budgets } = await get('/budgets')
    expect(budgets.map(({ id }: { id: string }) => id).toSorted()).toEqual(['all', 'desk'])
    for (const { id, all: part } of budgets) {
      close(part.guessed, COST, `the guess in the budget ${id}`)
      close(Number(part.used) - Number(part.guessed), WHOLE, `the budget ${id}`)
    }
  })

  test('is the sum of its lines, in each grouping and in each file', async () => {
    const { days, agents, workflows, models } = await get(`/costs?${DAYS}`)
    for (const [by, lines] of Object.entries({ days, agents, workflows, models })) close(sumOf((lines as Said[]).map(({ costUsd }) => costUsd)), WHOLE, `Cost by ${by}`)
    for (const by of ['agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'day', 'all']) close(sumOf((await get(`/usage?month=2026-11&by=${by}`)).lines.map(({ costUsd }: Said) => costUsd)), WHOLE, `the month by ${by}`)
    for (const by of ['package', 'agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'day', 'week', 'month']) {
      close(sumOf((await get(`/usage/report?${DAYS}&by=${by}`)).lines.map(({ costUsd }: Said) => costUsd)), WHOLE, `any days by ${by}`)
      close(sumOf(await columnOf(`/usage/report?${DAYS}&by=${by}&format=csv`, 'cost_usd')), WHOLE, `the file of any days by ${by}`)
    }
    close(sumOf(await columnOf('/usage?month=2026-11&by=all&format=csv', 'cost_usd')), WHOLE, 'the file of the month')
    close(sumOf((await get(`/runs?${DAYS}&limit=100`)).runs.map(({ costUsd }: Said) => costUsd)), WHOLE, 'the runs one by one')
    for (const rows of ['case', 'conversation']) close(sumOf((await get(`/runs/rows?${DAYS}&rows=${rows}`)).rows.map(({ costUsd }: Said) => costUsd)), rows === 'conversation' ? 2 * COST : WHOLE, `the runs by ${rows}`)
    close(sumOf((await get(`/runs/numbers?${DAYS}`)).bars.map(({ costUsd }: Said) => costUsd)), WHOLE, 'the bars above the runs')
    close(sumOf((await get(`/runs/uses?${DAYS}`)).uses.filter(({ kind }: { kind: string }) => kind === 'model').map(({ costUsd }: Said) => costUsd)), WHOLE, 'the models of the runs')
  })

  test('is the same for each day, and a call counts on the day on which it was made', async () => {
    const seen = (lines: Array<Said & { day: string }>) => lines.map(({ day, costUsd, runs, calls }) => ({ day, costUsd: Number(Number(costUsd).toFixed(9)), runs, calls })).toSorted((a, b) => (a.day < b.day ? -1 : 1))
    expect(seen((await get(`/costs?${DAYS}`)).days)).toEqual(seen(TRUTH as never))
    expect(seen((await get('/usage?month=2026-11&by=day')).lines)).toEqual(seen(TRUTH as never))
    for (const { day, costUsd } of TRUTH) close((await get(`/costs?from=${day}&to=${day}`)).total.costUsd, costUsd, day)
    // a run has one beginning: in the list of the runs all that it cost stands on that day
    const bars = (await get(`/runs/numbers?${DAYS}`)).bars.filter(({ costUsd }: Said) => Number(costUsd) > 0).map(({ costUsd }: Said) => Number(Number(costUsd).toFixed(9)))
    expect(bars).toEqual([TRUTH[0]!.costUsd, TRUTH[1]!.costUsd, TRUTH[2]!.costUsd + TRUTH[3]!.costUsd].map((usd) => Number(usd.toFixed(9))))
  })

  test('is what the agent of this day says too, and what its conversation says', async () => {
    const [refunds] = (await get('/agents')).agents
    close(refunds.today.costUsd, TRUTH[3]!.costUsd, 'the agent today')
    expect(refunds.today.runs).toBe(TRUTH[3]!.runs)
    const { conversations: [talk] } = await get('/conversations', mia)
    close(talk.costUsd, 2 * COST, 'the conversation in the list')
    close((await get(`/conversations/${talk.id}`, mia)).costUsd, 2 * COST, 'the conversation')
  })

  test('reaches Studio without the runs for tests, which its page says, and is for each agent what it is for each package', async () => {
    const told = await program.runtime.store.asAdministrator(async (tx) => ({ days: await listUntoldDays(tx, 100), agents: await listUntoldAgentDays(tx, 100) }))
    for (const { day, costUsd } of TRUTH) {
      // Studio keeps six digits behind the point
      const truth = costUsd - (day === '2026-11-04' ? OF_TESTS : 0)
      for (const [place, lines] of Object.entries(told)) expect([place, day, sumOf(lines.filter((one) => one.day === day).map((one) => one.costUsd)).toFixed(5)]).toEqual([place, day, truth.toFixed(5)])
    }
    // neither those for tests nor those that another run has started
    expect(sumOf(told.days.map(({ started }) => started))).toBe(RUNS + 1 - 2)
  })
})

describe('what models cost beside the runs', () => {
  test('is on the page Cost with what it was for, and with the runs it is all that the vendor was paid for', async () => {
    const beside = await get(`/costs/beside-runs?${DAYS}`)
    const asked = world.heard.filter(({ told }) => isCheck(told)).length
    expect(asked).toBe(2)
    expect(beside).toMatchObject({ from: '2026-11-01', to: '2026-11-30', countedFrom: '2026-11-03', costUsd: '0.0075', lines: [{ what: 'checks', calls: 2, callsWithoutPrice: 0, tokensIn: 2000, tokensOut: 100, costUsd: '0.0075' }] })
    expect(await get('/costs/beside-runs')).toMatchObject({ from: '2026-11-06', costUsd: '0', lines: [] })
    const talks = (await get('/costs?from=2026-11-03&to=2026-11-03')).total.costUsd
    close(Number(talks) + Number(beside.costUsd), world.heard.length * COST, 'all answers of the made-up vendor')
  })

  test('is shown to those who see what the runs cost, and the days are as in the page Cost', async () => {
    expect((await call(program, mia, 'GET', at('/costs/beside-runs'))).status).toBe(403)
    expect((await call(program, ada, 'GET', at('/costs/beside-runs?from=2026-11-06&to=2026-11-05'))).status).toBe(400)
    expect((await call(program, ada, 'GET', at('/costs/beside-runs?from=2016-01-01&to=2026-11-05'))).status).toBe(400)
  })
})

/** A column of a file with commas, by the name that programs know. */
async function columnOf(path: string, name: string): Promise<string[]> {
  const answer = await fetch(`${program.url}${at(path)}`, { headers: ada.headers })
  const text = await answer.text()
  expect([path, answer.status]).toEqual([path, 200])
  const [head, ...lines] = text.trim().split('\r\n').map((line) => line.split(','))
  const index = head!.indexOf(name)
  expect([path, index >= 0]).toEqual([path, true])
  return lines.map((cells) => cells[index]!)
}
