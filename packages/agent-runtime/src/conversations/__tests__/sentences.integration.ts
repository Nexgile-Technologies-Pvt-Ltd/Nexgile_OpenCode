/** Which sentences of an answer have a source (SAF-5), in a conversation that is kept: what the person reads, what counts for the next answer, and what a chat program and a file say. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { asksFor, type Knows, type KnowsAsks, verdictsFor } from '../../testing/made-up-verdicts.ts'
import { ASKS_INSTRUCTIONS, INSTRUCTIONS } from '../../claims/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { Json } from '../../contracts/index.ts'
import { MemoryGateway, type Reply, type ScriptedAnswer } from '../../testing/index.ts'
import { conversationAsMarkdown, type MessageTaken, talksOf } from '../index.ts'
import type { MessageView } from '../types.ts'
import { MIA, placesWith, TalkWorld, textOf } from './world.ts'

setDefaultTimeout(60_000)

let t: TalkWorld
beforeAll(async () => {
  t = await TalkWorld.open()
  await t.w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'lea', 'approver', 'hand', 'test', now())`
})
afterAll(() => t?.drop())
beforeEach(() => {
  t.policy = DEFAULT_CONTENT_POLICY
  t.gateway = new MemoryGateway({ reads: { 'find-rules': { run: () => RULES }, 'get-invoice': { run: () => ({ invoiceId: 'A-17', amount: '20.00', status: 'paid' }) } } })
})
afterEach(() => expect(t.w.warnings).toEqual([]))

const RULES = [{ title: 'Rules for returns', address: 'https://handbook.example.com/returns', version: '7', place: 'Section 2', text: 'Goods come back within 30 days.' }]
const KNOWS: Knows = { 'A-17 is paid': 'status: paid', 'Goods come': 'Goods come back within 30 days', 'You wrote': 'My address is', 'We send': null, 'The money': null }
const sources = (below: string) => (agent: string) => `${agent}\nsources: { every_sentence: true, below: ${below} }\n`
const looks: ScriptedAnswer = { calls: [{ name: 'get-invoice', input: { invoiceId: 'A-17' } }, { name: 'find-rules', input: { question: 'returns' } }] }
const says = (...script: Array<ScriptedAnswer | Reply>) =>
  t.says((request, place, signal) => {
    if (request.instructions === INSTRUCTIONS) return verdictsFor((request.messages[0] as { text: string }).text, KNOWS)
    const next = script[Math.min(place, script.length - 1)]!
    return typeof next === 'function' ? next(request, place, signal) : next
  })
const heldOf = ({ parts }: MessageView) => parts.find((part) => part.kind === 'held')
const sentencesOf = (message: MessageView) => heldOf(message)!.sentences.map(({ start, end, is }) => [textOf(message)!.slice(start, end), is])
const TEXT = 'A-17 is paid. Goods come back within 30 days. We send you a voucher.'

describe('what the person reads', () => {
  test('has each sentence with its sources, and without what they say: that opens at the source', async () => {
    await t.activate(sources('say_so'))
    says(looks, TEXT)
    const answer = await t.answer(await t.begin('Is A-17 paid, and what if I send it back?'))
    expect(textOf(answer)).toBe('A-17 is paid. [source 1] Goods come back within 30 days. [source 2] We send you a voucher.')
    expect(sentencesOf(answer)).toEqual([['A-17 is paid. [source 1]', 'held'], ['Goods come back within 30 days. [source 2]', 'held'], ['We send you a voucher.', 'none']])
    const held = heldOf(answer)!
    expect(held).toMatchObject({ claims: 3, held: 2, percent: 67, least: '0.8', became: 'said', without: null, sources: [{ kind: 'read', number: 1 }, { kind: 'read', title: 'Look into the rules for returns: returns', number: 2 }] })
    expect(held.passages).toEqual([{ source: 0, place: '', mark: expect.any(String), quote: null }, { source: 1, place: '', mark: expect.any(String), quote: null }])
    expect(JSON.stringify(held)).not.toContain('20.00')
  })

  test('what the person said themselves stands there, with their own values, also behind signs of other lengths', async () => {
    t.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'hide' } } }
    await t.activate(sources('say_so'))
    says((request) => `You wrote from ${/\[email 1 \w+\]/.exec(JSON.stringify(request.messages))![0]}. We send you a voucher.`)
    const answer = await t.answer(await t.begin('My address is ada.with-a-very-long-name@acme.test.'))
    expect(sentencesOf(answer)).toEqual([['You wrote from ada.with-a-very-long-name@acme.test.', 'held'], ['We send you a voucher.', 'none']])
    expect(heldOf(answer)!.passages).toEqual([{ source: 0, place: '', mark: expect.any(String), quote: 'My address is ada.with-a-very-long-name@acme.test.' }])
  })

  test('what an answer has shown counts for the next one, and what it only said does not', async () => {
    await t.activate(sources('say_so'))
    says(looks, TEXT)
    const first = await t.begin('Is A-17 paid?')
    await t.answer(first)
    says('A-17 is paid. We send you a voucher.')
    const second = await t.answer(await t.send(first.conversation, 'Sure?'))
    expect(sentencesOf(second).map(([, is]) => is)).toEqual(['held', 'none'])
    // it has the sign that the source had, and is one of this answer now
    expect(textOf(second)).toStartWith('A-17 is paid. [source 1]')
  })

  test('nothing is said of an agent whose package does not want it', async () => {
    await t.activate()
    says(looks, TEXT)
    expect(heldOf(await t.answer(await t.begin('Is A-17 paid?')))).toBeUndefined()
  })
})

describe('a person decides first', () => {
  const decided = async (taken: MessageTaken, answer: Json) => {
    const question = await t.w.question(taken.runId)
    const waits = await t.answerNow(taken)
    await t.w.questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: answer as never })
    return { waits, question, answer: await t.answer(taken) }
  }

  test('nobody reads a word before, and then what that person has left of it', async () => {
    await t.activate(sources('person'))
    says(looks, TEXT.replace('a voucher', 'a green voucher'))
    const taken = await t.begin('Is A-17 paid?')
    const { waits, question, answer } = await decided(taken, { answer: 'without' })
    expect([waits.state, textOf(waits), waits.parts.filter(({ kind }) => kind === 'question')]).toEqual(['waits', null, [expect.objectContaining({ role: 'approver', state: 'open' })]])
    expect(question.request.text).toContain('1. We send you a green voucher.')
    expect(textOf(answer)).toBe('A-17 is paid. [source 1] Goods come back within 30 days. [source 2]')
    expect(heldOf(answer)).toMatchObject({ claims: 2, held: 2, became: 'taken_out' })
    // it goes with the conversation, also what the person was asked
    expect(await t.talks.remove('finance', MIA.id, taken.conversation)).toBe(true)
    await t.w.engine.forget(taken.runId)
    expect(await placesWith(t, 'We send you a green voucher')).toEqual([])
  })

  test('it does not go: there is no answer', async () => {
    await t.activate(sources('person'))
    says(looks, TEXT)
    const { answer } = await decided(await t.begin('Is A-17 paid?'), { answer: 'stop' })
    expect(answer).toMatchObject({ state: 'failed', problem: { code: 'not_sourced' } })
    expect(textOf(answer)).toBeNull()
  })
})

describe('what was asked, and is not in the answer', () => {
  const asks = (below: string) => (agent: string) => `${agent}\nsources: { every_sentence: false, every_question: true, below: ${below} }\n`
  const WHOLE = 'Is A-17 paid? And please send the invoice to ada.with-a-very-long-name@acme.test.'
  const ASKED: KnowsAsks = { 'Is A-17': [['whether A-17 is paid', 'is paid']], 'And please': [['send the invoice', 'The invoice']] }
  const answers = (...texts: string[]) => {
    let next = 0
    return t.says((request) => (request.instructions === ASKS_INSTRUCTIONS ? asksFor((request.messages[0] as { text: string }).text, ASKED) : texts[next++]!))
  }

  test('stands below it, with the words of the person as they wrote them, in the conversation, in a chat program and in a file', async () => {
    t.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'hide' } } }
    await t.activate(asks('say_so'))
    answers('A-17 is paid.')
    const taken = await t.begin(WHOLE)
    const answer = await t.answer(taken)
    expect(heldOf(answer)).toMatchObject({ claims: 0, held: 0, became: 'said', asks: { asked: 2, answered: 1 } })
    expect(heldOf(answer)!.asked).toEqual([
      { quote: 'Is A-17 paid?', says: 'whether A-17 is paid', is: 'answered', by: [0] },
      { quote: 'And please send the invoice to ada.with-a-very-long-name@acme.test.', says: 'send the invoice', is: 'left_out', by: [] },
    ])
    const turn = await talksOf({ conversations: t.talks, linkTo: () => '' }).turn('finance', { conversation: taken.conversation, turn: String(taken.turn) })
    if (turn.kind !== 'done') throw new Error(turn.kind)
    expect(turn.answer).toMatchObject({ text: 'A-17 is paid.', leftOut: ['send the invoice'] })
    expect(turn.answer.unsourced).toBeUndefined()
    const whole = (await t.talks.whole('finance', MIA.id, taken.conversation))!
    expect(conversationAsMarkdown(whole, { language: 'en', timeZone: 'Europe/Berlin' })).toContain('> A-17 is paid.\n>\n> (This answer says nothing about: send the invoice)')
    expect(conversationAsMarkdown(whole, { language: 'de', timeZone: 'Europe/Berlin' })).toContain('> A-17 is paid.\n>\n> (Diese Antwort sagt nichts zu: send the invoice)')
    // and it goes with the conversation
    expect(await t.talks.remove('finance', MIA.id, taken.conversation)).toBe(true)
    await t.w.engine.forget(taken.runId)
    expect(await placesWith(t, 'with-a-very-long-name')).toEqual([])
  })

  test('the agent writes it once more, and only the whole answer is read; a later message that asks for nothing is held against nothing older', async () => {
    await t.activate(asks('try_again'))
    answers('A-17 is paid.', 'A-17 is paid. The invoice goes to that address.')
    const first = await t.begin(WHOLE)
    const answer = await t.answer(first)
    expect(textOf(answer)).toBe('A-17 is paid. The invoice goes to that address.')
    expect(heldOf(answer)).toMatchObject({ became: 'enough', asks: { asked: 2, answered: 2 } })
    answers('You are welcome.')
    expect(heldOf(await t.answer(await t.send(first.conversation, 'Thank you!')))).toMatchObject({ became: 'enough', asks: { asked: 0, answered: 0 }, asked: [] })
  })
})

describe('where no color can say it', () => {
  test('a chat program and a file say it in words', async () => {
    await t.activate(sources('say_so'))
    says(looks, `${TEXT}\n\n| What | When |\n| --- | --- |\n| The money comes | tomorrow |`)
    const taken = await t.begin('Is A-17 paid?')
    await t.answer(taken)
    const turn = await talksOf({ conversations: t.talks, linkTo: () => '' }).turn('finance', { conversation: taken.conversation, turn: String(taken.turn) })
    if (turn.kind !== 'done') throw new Error(turn.kind)
    const { text, unsourced } = turn.answer
    expect(unsourced!.map(({ at }) => text.slice(0, at).split(/[.|]\s/).at(-1))).toEqual(['[2] We send you a voucher.', 'tomorrow'])
    const whole = (await t.talks.whole('finance', MIA.id, taken.conversation))!
    const file = conversationAsMarkdown(whole, { language: 'de', timeZone: 'Europe/Berlin' })
    expect(file).toContain('Goods come back within 30 days. [2] We send you a voucher. (Das sagt keine Quelle.)')
    expect(file).toContain('| The money comes | tomorrow (Das sagt keine Quelle.) |')
  })
})
