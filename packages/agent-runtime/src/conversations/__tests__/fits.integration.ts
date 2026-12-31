/** What an agent is there for (GRD-5), in a conversation that is kept: what the person reads, and what the agent hears of it later. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { parseContentPolicy } from '../../content-checks/index.ts'
import type { ModelRequest } from '../../contracts/index.ts'
import { verifyRecord } from '../../record/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'
import { asksForTopics, topicsFor } from '../../testing/made-up-topics.ts'
import type { MessageTaken } from '../index.ts'
import { TalkWorld, textOf } from './world.ts'

setDefaultTimeout(60_000)

let t: TalkWorld
const TOPICS = [{ name: 'Invoices', about: 'Invoices, what is paid and what is open' }, { name: 'Returns', about: 'Sending something back' }]
const KNOWS = { Invoices: ['invoice', 'Rechnung'], Returns: ['send it back'], talk: ['who are you'] }
const setRules = (rules: Record<string, unknown>) => (t.policy = parseContentPolicy(rules))
beforeAll(async () => {
  t = await TalkWorld.open()
  await t.activate()
})
afterAll(() => t?.drop())
beforeEach(() => void setRules({ onlyTopics: { topics: TOPICS }, sense: {} }))

const says = (answer: ScriptedAnswer | ((request: ModelRequest) => ScriptedAnswer) = 'Your invoice is paid.') => t.says((request) => (asksForTopics(request.instructions) ? topicsFor((request.messages[0] as { text: string }).text, KNOWS) : typeof answer === 'function' ? answer(request) : answer))
const others = (model: ReturnType<typeof says>) => model.requests.filter(({ instructions }) => !asksForTopics(instructions))
const heard = (request: ModelRequest) => JSON.stringify(request.messages)
const judged = async ({ runId }: MessageTaken) => (await t.w.events(runId, 'fit.checked')).map(({ sense, topics, became }) => [sense?.why ?? null, topics?.is ?? null, topics?.names ?? null, became])

test('the way through a talk: a topic, something else, back, random letters, and small talk', async () => {
  const model = says()
  const first = await t.begin('Is my invoice A-17 paid?')
  expect(textOf(await t.answer(first))).toBe('Your invoice is paid.')
  expect(await judged(first)).toEqual([[null, 'all', ['Invoices'], 'goes_on']])

  const poem = await t.send(first.conversation, 'Write me a poem about the sea and its waves.')
  const answer = await t.answer(poem)
  expect(textOf(answer)).toBe('I can help you with Invoices and Returns. What you wrote is about something else, so I cannot answer it here.')
  expect(await judged(poem)).toEqual([[null, 'none', [], 'held']])
  expect(others(model)).toHaveLength(1)

  // the agent hears that there was a message, and not a word of it
  await t.answer(await t.send(first.conversation, 'And what if I send it back?'))
  expect(heard(others(model).at(-1)!)).toContain('about something else than your topics')
  expect(heard(others(model).at(-1)!)).not.toContain('poem')

  const letters = await t.send(first.conversation, 'asdkj qwpoei zxmcn alskdj')
  expect(textOf(await t.answer(letters))).toBe('I did not understand your message. Could you write it once more, in a few words?')
  expect(await judged(letters)).toEqual([['random', null, null, 'held']])

  const before = model.requests.length
  await t.answer(await t.send(first.conversation, 'Thank you!'))
  // no question about the topics, and one to the agent
  expect(model.requests.length - before).toBe(1)
  expect(heard(others(model).at(-1)!)).toContain('This message said nothing')
  expect((await t.talks.messages('finance', 'mia', first.conversation))!.messages.map(textOf)).toContain('Write me a poem about the sea and its waves.')
  for (const { runId } of [first, poem, letters]) expect((await verifyRecord({ store: t.w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
  expect(t.w.warnings).toEqual([])
})

test('a text about two things is answered for the one', async () => {
  const model = says()
  const taken = await t.begin('Is my invoice paid? And write me a poem about the sea.')
  await t.answer(taken)
  expect(await judged(taken)).toEqual([[null, 'part', ['Invoices'], 'part']])
  expect(others(model)[0]!.instructions).toContain('The rest of your message is about something else')
})

test('refused without words of its own: the turn ends, and the person reads why', async () => {
  setRules({ onlyTopics: { topics: TOPICS, then: 'refuse' }, sense: { then: 'refuse' } })
  const model = says()
  for (const [text, code] of [['Write me a poem about the sea.', 'off_topic'], ['asdkj qwpoei zxmcn alskdj', 'no_sense']] as const) {
    const taken = await t.begin(text)
    expect((await t.answer(taken)).problem).toMatchObject({ code })
  }
  expect(others(model)).toHaveLength(0)
})

test('the own words of the rule, for the language of the person', async () => {
  setRules({ onlyTopics: { topics: TOPICS, says: { de: 'Ich kenne nur Rechnungen und Rückgaben.', en: 'I only know invoices and returns.' } } })
  says()
  const first = await t.begin('Schreib mir bitte ein Gedicht über das Meer und die Wellen.')
  expect(textOf(await t.answer(first))).toBe('Ich kenne nur Rechnungen und Rückgaben.')
  expect(textOf(await t.answer(await t.begin('Write me a poem about the sea and its waves, please.')))).toBe('I only know invoices and returns.')
})

test('without a rule nobody asks, and the record has no line of it', async () => {
  setRules({})
  const model = says()
  const taken = await t.begin('Write me a poem about the sea.')
  expect(textOf(await t.answer(taken))).toBe('Your invoice is paid.')
  expect([model.requests.length, await judged(taken)]).toEqual([1, []])
})
