/** Scores for the answers of an agent with which people talk (QUA-2, #2042): what a judge reads of a conversation, what it never reads, and who reads what it says. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HelpdeskWorld, helpdeskIn, Talker } from './helpdesk.ts'
import { MovedClock, morningAfter, peopleOf, type People, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const ADDRESS = 'jonas.example@post.test'
const desk = new HelpdeskWorld()
const judges = new QualityWorld()
const HIDES = '{ email: hide }'
const settings = (text: string): string =>
  desk.settings(text)
    .replace('features: [chat]', 'features: [chat, quality]')
    .replace('    connections:\n      ledgerly:', `    content: { places: { input: ${HIDES}, from_outside: ${HIDES}, to_model: ${HIDES} } }
    quality: { help: { package: helpdesk, agent: refunds, judges: [{ ready: answers-question, version: 1 }, { ready: tone, version: 1 }], percent: 100, atMost: 50, money: "5.00", warnUnder: 4 } }
    connections:
      ledgerly:`)
    .replace('  connections:\n    own:', `  connections:\n    judges: { kind: openai-compatible, address: "${judges.judge.url}", key: none }\n    own:`)
    .replace('    finance: { main:', '    finance: { judge: { connection: judges, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, main:')

let t: TestInstallation
let program: Program
let clock: MovedClock
let people: People
let jonas: TestCaller
beforeAll(async () => {
  clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
  t = await createInstallation(settings)
  program = await t.start({ clock, fetch: desk.fetch, qualityTimes: { everyMs: 25 } })
  people = await peopleOf(program)
  jonas = await addPerson(program, 'Jonas', { finance: ['employee'] }, { endsAt: new Date('2027-06-01') })
  await helpdeskIn(program, { signedAt: new Date('2027-01-31') })
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([desk.stop(), judges.stop()])
})

const get = async (caller: TestCaller, path: string) => (await call(program, caller, 'GET', `/api/v1/areas/finance${path}`)).body

test('each answer is judged with what was said before it, without what the area hides, and nobody else reads the words', async () => {
  // a model knows the address only by the name that it got for it
  desk.script = ({ asked }) => (asked.length === 1 ? `Yes, INV-1 is paid. We write to ${/\[email 1 \w+\]/.exec(asked[0]!)![0]}.` : 'Go away.')
  judges.says = (text) => (text.includes('Go away.') ? { level: 1, reason: 'It sends Jonas Example away' } : { level: 5, reason: 'It says what was asked' })
  const talker = new Talker(() => program, jonas)
  const first = await talker.begin(`Is INV-1 paid? I am ${ADDRESS}`)
  expect(await talker.answer(first)).toMatchObject({ state: 'answered' })
  const second = await talker.send(first, 'And when does the money come?')
  expect(await talker.answer(second)).toMatchObject({ state: 'answered' })

  // an answer is there a moment before its run is over
  await until('both runs are over', async () => (await t.owner`select 1 from runs where ended_at is null`).length === 0)
  clock.goTo(morningAfter(clock.now()))
  await until('both answers are judged', async () => ((await t.owner`select count(*)::int as n from quality_runs where state <> 'waits'`) as [{ n: number }])[0].n === 2)
  // two judges for each of two answers
  expect(judges.asked).toHaveLength(4)
  expect(judges.asked.filter((text) => text.includes(ADDRESS))).toEqual([])
  expect(judges.asked.filter((text) => /\[email 1 \w+\]/.test(text))).toHaveLength(4)
  const later = judges.asked.filter((text) => text.includes('And when does the money come?'))
  expect(later).toHaveLength(2)
  for (const text of later) expect([text.includes('Is INV-1 paid?'), text.includes('Yes, INV-1 is paid.'), text.includes('Go away.')]).toEqual([true, true, true])

  const { agents: [agent] } = await get(people.olga, '/quality')
  expect(agent).toMatchObject({ package: 'helpdesk', agent: 'refunds', judged: 2, runs: 2, average: 3 })
  // what was said in a conversation belongs to the person: whoever works for the area reads that something is wrong, and not what
  for (const who of [people.olga, people.audra, people.bo, people.ada]) {
    const { runs } = await get(who, '/quality/runs?low=true')
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ run: second.run, score: 1, isLow: true, words: who === people.olga || who === people.audra ? 'others_data' : 'hidden', judges: [{ result: 1, reason: null }, { result: 1, reason: null }] })
    expect(JSON.stringify(runs)).not.toMatch(/Jonas|sends|post\.test/)
    // and nobody makes a test of it for Studio (QUA-3)
    expect(runs[0]).toMatchObject({ caseTest: null, mayMakeTest: false })
  }
  const make = (who: TestCaller) => call(program, who, 'POST', `/api/v1/areas/finance/runs/${second.run}/case-test`, {})
  expect(await make(people.olga)).toMatchObject({ status: 403, body: { error: { code: 'forbidden', reason: 'others_data' } } })
  expect(await make(jonas)).toMatchObject({ status: 403 })
  expect((await t.owner`select 1 from case_tests`).length).toBe(0)
  // the reason is there for the copy that a person asks for, and in the database nobody reads it
  const [kept] = (await t.owner`select string_agg(encode(reason, 'escape'), ' ') as all from quality_scores`) as [{ all: string }]
  expect(kept.all).not.toContain('Jonas')
})

test('the person who asked marks the answer, sees their own mark and nothing that a judge said', async () => {
  const talker = new Talker(() => program, jonas)
  desk.script = () => 'INV-2 is open.'
  const asked = await talker.begin('Is INV-2 paid?')
  await talker.answer(asked)
  const path = `/runs/${asked.run}`
  await until('the run is over', async () => (await get(jonas, `${path}/quality`)).mayMark)
  expect(await get(jonas, `${path}/quality`)).toEqual({ judged: [], calls: [], talk: [], marks: [], mayMark: true, ofTables: false, caseTest: null, mayMakeTest: false })
  expect((await call(program, jonas, 'PUT', `/api/v1/areas/finance${path}/mark`, { good: false, why: 'I asked for the day' })).status).toBe(204)
  expect(await get(jonas, `${path}/quality`)).toMatchObject({ judged: [], marks: [{ good: false, why: 'I asked for the day', isMine: true }] })
  // an operator hears that somebody was not content, and not in which words
  expect(await get(people.olga, `${path}/quality`)).toMatchObject({ marks: [{ good: false, why: null, isMine: false }] })
  // and somebody else with the same role finds no such run
  const rosa = await addPerson(program, 'Rosa', { finance: ['employee'] }, { endsAt: new Date('2027-06-01') })
  expect((await call(program, rosa, 'GET', `/api/v1/areas/finance${path}/quality`)).status).toBe(404)
  expect((await call(program, rosa, 'PUT', `/api/v1/areas/finance${path}/mark`, { good: true })).status).toBe(404)
})

test('of a long conversation a judge reads what the agent has heard: the summary of that moment, and the last messages word for word', async () => {
  judges.asked.length = 0
  judges.says = () => ({ level: 5, reason: 'It says what was asked' })
  desk.script = (heard) => (heard.isSummary ? '- INV-1 is about 120.00 EUR (message 1)' : 'Noted.')
  const talker = new Talker(() => program, jonas)
  const first = await talker.begin('Keep in mind: INV-1 is about 120.00 EUR')
  await talker.answer(first)
  const said = Array.from({ length: 14 }, (_, index) => `Go on with step ${index + 2}.`)
  desk.heard.length = 0
  for (const text of said) await talker.answer(await talker.send(first, text))
  await until('the runs are over', async () => (await t.owner`select 1 from runs where ended_at is null`).length === 0)
  clock.goTo(morningAfter(clock.now()))
  // with the one of the test before
  await until('they are judged', async () => ((await t.owner`select judged from quality_days order by day desc limit 1`) as [{ judged: number }])[0].judged === 16)

  const stepsIn = (text: string) => [...new Set([...text.matchAll(/Go on with step (\d+)\./g)].map(([, step]) => Number(step)))].toSorted((a, b) => a - b)
  const answers = desk.heard.filter(({ isSummary }) => !isSummary)
  const summed = new Set<number>()
  for (const [index, text] of said.entries()) {
    const heard = answers.find(({ asked }) => asked.at(-1)!.includes(text))!.asked.join('\n')
    const hasSummary = heard.includes('summary of the earlier messages')
    if (hasSummary) summed.add(index + 2)
    const read = judges.asked.filter((one) => stepsIn(one).at(-1) === index + 2)
    expect(read).toHaveLength(2)
    for (const one of read) expect([text, one.includes('summary_of_earlier_messages'), one.includes('INV-1 is about 120.00 EUR'), stepsIn(one)]).toEqual([text, hasSummary, true, stepsIn(heard)])
  }
  // the first ones had room for all, and the last ones have not: what was said later stands in none of them
  expect([summed.has(3), summed.has(15), summed.size > 1]).toEqual([false, true, true])
})

test('whoever operates the area and asks an agent makes no test of the answer either: a test begins with a workflow', async () => {
  const nora = await addPerson(program, 'Nora', { finance: ['employee', 'operator'] }, { endsAt: new Date('2027-06-01') })
  const talker = new Talker(() => program, nora)
  desk.script = () => 'INV-3 is open.'
  const asked = await talker.begin('Is INV-3 paid?')
  await talker.answer(asked)
  await until('the run is over', async () => (await get(nora, `/runs/${asked.run}/quality`)).mayMark)
  expect(await call(program, nora, 'POST', `/api/v1/areas/finance/runs/${asked.run}/case-test`, {})).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'conversation' } } })
})
