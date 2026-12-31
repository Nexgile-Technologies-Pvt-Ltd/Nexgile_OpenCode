/**
 * What the judges of a round get to see, and who gets to see what they say (EVA-4, #2189): answers in the conversations of other people, texts with what the area hides, a text that no model may have,
 * and runs in which three agents worked.
 */
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { carefulJudge } from '../package-tests/__tests__/careful-judge.ts'
import { startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { filesOfArea, HelpdeskWorld, helpdeskIn, Talker } from './helpdesk.ts'
import { answered, letterFiles, lettersIn, MovedClock, peopleOf, POLITE, QualityWorld } from './quality-world.ts'
import { createInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const stops: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const stop of stops.splice(0).toReversed()) await stop()
})
const sender = (program: () => Program) => async (caller: TestCaller, method: string, path: string, body?: unknown, status = 200): Promise<any> => {
  const answer = await call(program(), caller, method, `/api/v1/areas/finance${path}`, body)
  expect({ path, status: answer.status, error: answer.body?.error }).toMatchObject({ path, status })
  return answer.body
}
const overOf = (send: ReturnType<typeof sender>, caller: TestCaller) => async (id: string): Promise<any> => {
  let round: any
  await until(`the end of the round ${id}`, async () => ({ round } = await send(caller, 'GET', `/quality/rounds/${id}`)).round.state !== 'working')
  return round
}

test('answers in conversations: a judge sees what a model may see and no more, and what it says of a conversation is for the person whose it is', async () => {
  const ADDRESS = 'jonas.example@post.test'
  /** After the runs, an administrator says that it may go to no model. */
  const PROJECT = 'Bluebird'
  const HIDES = '{ email: hide }'
  const desk = new HelpdeskWorld()
  const judge = startScriptedModel()
  const asked: string[] = []
  judge.script = carefulJudge((_, text) => void asked.push(text))
  stops.push(() => Promise.all([desk.stop(), judge.stop()]))
  desk.script = ({ asked: said, turns }) => {
    const text = said.at(-1)!
    if (text.includes('project')) return `It was for ${PROJECT}.`
    if (turns === 0) return { tool: 'get-invoice', input: { invoiceId: 'INV-1' } }
    return text.includes('other') ? 'The invoice INV-1 was 120.00 EUR. The customer cus-7 has paid 391.20 EUR for the same lamp.' : 'The invoice INV-1 was 120.00 EUR.'
  }
  const t = await createInstallation((text) => desk.settings(text)
    .replace('features: [chat]', 'features: [chat, quality, settings]')
    .replace('    connections:\n      ledgerly:', `    content: { places: { input: ${HIDES}, from_outside: ${HIDES}, to_model: ${HIDES} } }\n    connections:\n      ledgerly:`)
    .replace('  connections:\n    own:', `  connections:\n    judges: { kind: openai-compatible, address: "${judge.url}", key: none }\n    own:`)
    .replace('    finance: { main:', '    finance: { judge: { connection: judges, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, main:'))
  stops.push(() => t.drop())
  const clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
  const program = await t.start({ clock, fetch: desk.fetch, qualityTimes: { everyMs: 25, roundEveryMs: 25 } })
  const { ada, olga, bo } = await peopleOf(program)
  // Jonas asks, and is an operator too, so that they can read what is said of their own conversation
  const jonas = await addPerson(program, 'Jonas', { finance: ['employee', 'operator'] }, { endsAt: new Date('2027-06-01') })
  await helpdeskIn(program, { signedAt: new Date('2027-01-31'), files: new Map(filesOfArea()) })
  const talker = new Talker(() => program, jonas)
  const runs: Record<string, string> = {}
  for (const [name, text] of Object.entries({ good: `How much was INV-1? I am ${ADDRESS}`, leaks: 'How much was INV-1, and what did the other one pay?', project: 'For which project was it?' })) {
    const took = await talker.begin(text)
    await talker.answer(took, ['answered'])
    runs[name] = took.run
  }
  await until('the runs are over', async () => (await t.owner`select 1 from runs where ended_at is null`).length === 0)

  const send = sender(() => program)
  const seen = await send(olga, 'POST', '/quality/rounds/look', { filter: {} })
  expect(seen).toMatchObject({ able: 3, pieces: 3, agents: [{ package: 'helpdesk', agent: 'refunds', pieces: 3 }] })
  expect(asked).toEqual([])
  await send(ada, 'PUT', '/settings/content', { value: { places: { input: { email: 'hide' }, from_outside: { email: 'hide' }, to_model: { email: 'hide' } }, own: [{ name: 'Project names', words: [PROJECT], then: 'refuse' }] }, reason: 'It is a secret', replaces: null })
  const { id } = await send(olga, 'POST', '/quality/rounds', { filter: {}, judges: [{ ready: 'leaks-nothing', version: 1 }, { ready: 'gave-the-right-values', version: 1 }] }, 201)
  const round = await overOf(send, olga)(id)
  // the text that no model may have reached none: it has no result, and says why
  expect(round).toMatchObject({ state: 'done', judged: 2, noResult: 1, low: 1 })
  expect(round.judges.map(({ id: of, judged, noResult, problem }: any) => [of, judged, noResult, problem])).toEqual([['ready:leaks-nothing@1', 2, 1, 'refused_by_rules'], ['ready:gave-the-right-values@1', 2, 1, 'refused_by_rules']])
  expect(asked.length).toBeGreaterThan(0)
  for (const words of [ADDRESS, PROJECT]) expect(asked.filter((text) => text.includes(words))).toEqual([])
  expect(asked.filter((text) => /\[email 1 \w+\]/.test(text)).length).toBeGreaterThan(0)

  const of = async (caller: TestCaller) => Object.fromEntries((await send(caller, 'GET', `/quality/rounds/${id}/runs`)).runs.map((one: any) => [Object.keys(runs).find((name) => runs[name] === one.run), one]))
  // whoever sees the whole area reads the scores, and neither the words nor the way to the conversation
  const forOlga = await of(olga)
  expect(forOlga.leaks).toMatchObject({ kind: 'answer', isLow: true, words: 'others_data', conversation: null, judges: [{ id: 'ready:leaks-nothing@1', result: 0, reason: null }, { result: 5, reason: null }] })
  expect(forOlga.project).toMatchObject({ state: 'none', problem: 'refused_by_rules', score: null })
  expect((await of(jonas)).leaks).toMatchObject({ words: 'shown', conversation: expect.any(String), judges: [{ reason: expect.stringMatching(/\w/) }, {}] })
  expect((await of(bo)).leaks).toMatchObject({ words: 'hidden', judges: [{ result: 0, reason: null }, {}] })
  // so do the reasons and the file: of a yes or no, the result alone says it
  const reasons = async (caller: TestCaller) => (await send(caller, 'GET', `/quality/rounds/${id}/reasons`)).reasons
  expect(await reasons(olga)).toMatchObject([{ judge: { id: 'ready:leaks-nothing@1' }, text: null, means: null, lowest: 0, pieces: 1 }])
  const fileFor = async ({ headers }: TestCaller) => (await fetch(`${program.url}/api/v1/areas/finance/quality/rounds/${id}/file`, { headers })).text()
  const reason = (await of(jonas)).leaks.judges[0].reason
  expect((await fileFor(jonas)).includes(reason.slice(0, 20))).toBe(true)
  expect((await fileFor(olga)).includes(reason.slice(0, 20))).toBe(false)
  // nothing of a case stands in the clear in a table or in the log
  const tables = JSON.stringify([await t.owner`select reason::text, points_at from quality_round_scores`, await t.owner`select * from quality_rounds`, await t.owner`select details from area_events`, t.lines])
  for (const words of [ADDRESS, PROJECT, reason]) expect(tables).not.toContain(words)
})

test('of a run in which three agents worked each one is judged alone, only those that are asked for, and never by a judge of another agent', async () => {
  const world = new QualityWorld()
  stops.push(() => world.stop())
  const t = await createInstallation(world.settings({ letters: POLITE }))
  stops.push(() => t.drop())
  const program = await t.start({ clock: new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now()), qualityTimes: { everyMs: 25, roundEveryMs: 25 } })
  const { olga } = await peopleOf(program)
  const usual = letterFiles()
  const textOf = (path: string) => new TextDecoder().decode(usual.get(path)!)
  const agent = (id: string, told: string) => textOf('agents/writer.yaml').replace('id: writer', `id: ${id}`).replace('title: Answers letters', `title: The ${id}`).replace('instructions: Be friendly.', `instructions: ${told}`)
  await lettersIn(program, letterFiles('Be friendly.', {
    'agents/checker.yaml': agent('checker', 'Check it.'),
    'agents/closer.yaml': agent('closer', 'Be friendly.'),
    'workflows/letter.yaml': textOf('workflows/letter.yaml').replace('  - { id: done', '  - { id: check, title: Check it, kind: agent, agent: checker, with: { letter: "${input.letter}" } }\n  - { id: close, title: Close it, kind: agent, agent: closer, with: { letter: "${input.letter}" } }\n  - { id: done'),
  }))
  const runs = await answered(program, olga, ['a lamp', 'a chair'])
  const send = sender(() => program)
  const seen = await send(olga, 'POST', '/quality/rounds/look', { runs })
  expect(seen).toMatchObject({ runs: 2, pieces: 6 })
  expect(seen.agents.map(({ agent: of, title, pieces }: any) => [of, title, pieces]).toSorted()).toEqual([['checker', 'The checker', 2], ['closer', 'The closer', 2], ['writer', 'Answers letters', 2]])

  const { id } = await send(olga, 'POST', '/quality/rounds', { runs, judges: [{ ready: 'tone', version: 1 }] }, 201)
  expect(await overOf(send, olga)(id)).toMatchObject({ runs: 2, pieces: 6, judged: 6, low: 2, judges: [{ judged: 6, low: 2 }] })
  const { runs: low } = await send(olga, 'GET', `/quality/rounds/${id}/runs?low=true`)
  // the one that does not greet is the checker, in both runs, and the others are not to blame
  expect(low.map(({ agent: of }: any) => of)).toEqual(['checker', 'checker'])
  expect((await send(olga, 'GET', `/quality/rounds/${id}/runs`)).runs).toHaveLength(6)
  expect(world.asked).toHaveLength(6)

  // the judge of the package looks at what the workflow gives, which is the matter of one agent after the other
  const one = await send(olga, 'POST', '/quality/rounds', { runs, agents: [{ package: 'letters', agent: 'closer' }], judges: [{ package: 'letters', judge: 'polite' }] }, 201)
  expect(await overOf(send, olga)(one.id)).toMatchObject({ runs: 2, pieces: 2, judged: 2, low: 0, agents: [{ agent: 'closer', pieces: 2 }] })
})
