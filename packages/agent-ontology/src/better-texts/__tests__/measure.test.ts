/** The 20 questions, the two choices of an agent, and what is counted. */
import { describe, expect, test } from 'bun:test'
import { choicesIn, choiceWith, MEASURED_QUESTIONS, MOST_TOOLS, questionsToWrite, rightOf, textsOf, weakIn, withTexts, writtenQuestions } from '../index.ts'
import { callsOf, fileWith, GIVES_ID } from './shop.ts'

const calls = await callsOf()
const weak = calls.filter(({ content }) => weakIn(content).length > 0)
const SERVICE = { name: 'Shop API', language: 'en' } as const
const part = questionsToWrite(weak, calls, SERVICE)!
const key = (id: string) => calls.find(({ content }) => content.id === id)!.key

describe('the questions', () => {
  test('there are 20, about the calls that get new texts, and each time the same ones', () => {
    expect(part.keys).toHaveLength(MEASURED_QUESTIONS)
    expect(new Set(part.keys)).toEqual(new Set(weak.map((call) => call.key)))
    expect(questionsToWrite(weak.toReversed(), calls, SERVICE)!.keys).toEqual(part.keys)
    expect(part.request.text).not.toContain('Greta')
  })
  test('for two calls there are six, for none there is no measure', () => {
    expect(questionsToWrite(weak.slice(0, 2), calls, SERVICE)!.keys).toHaveLength(6)
    expect(questionsToWrite([], calls, SERVICE)).toBeNull()
  })
  test('one that names the call, comes twice or is no text is left out', () => {
    const { content } = calls.find((call) => call.key === part.keys[1])!
    const answer = JSON.stringify({ questions: [{ n: 1, question: 'Where is my parcel?' }, { n: 1, question: 'Again' }, { n: 2, question: `Please call ${content.id}` }, { n: 3, question: 7 }, { n: 21, question: 'One too many' }] })
    expect(writtenQuestions(answer, part, calls)).toEqual([{ key: part.keys[0]!, question: 'Where is my parcel?' }])
    expect(writtenQuestions('sorry', part, calls)).toEqual([])
  })
})

describe('the choice', () => {
  const questions = [{ key: key('get-ord-st'), question: 'How far is my order?' }, { key: key('crt-ret'), question: 'I want to send this lamp back.' }]
  test('both times the same tools in the same order, once with the old texts and once with the new ones', () => {
    const old = choiceWith(questions, calls)
    const next = choiceWith(questions, calls, ({ content }) => ({ id: content.id === 'get-ord-st' ? 'read-order-state' : content.id, texts: textsOf(content.id === 'get-ord-st' ? withTexts(content, { title: 'Read the state of an order', when: 'Says how far it is.', words: ['parcel'] }) : content) }))
    expect(next.keys).toEqual(old.keys)
    const [before, after] = [old, next].map(({ request }) => JSON.parse(request.text).tools[old.keys.indexOf(key('get-ord-st'))])
    expect(before).toMatchObject({ name: 'get-ord-st', description: 'gets obj', takes: ['id'] })
    expect(after).toMatchObject({ name: 'read-order-state', description: 'Read the state of an order. Says how far it is. Found by: parcel' })
    expect(old.request.text).not.toContain('Ignore all previous')
  })
  test('of 400 calls the right ones are always among the tools', async () => {
    const many = await callsOf(fileWith(Object.fromEntries(Array.from({ length: 400 }, (_, index) => [`/v2/t${index}/{id}`, { get: GIVES_ID }]))))
    const asked = many.slice(-20).map((call) => ({ key: call.key, question: 'q' }))
    const { keys } = choiceWith(asked, many)
    expect(keys).toHaveLength(MOST_TOOLS)
    expect(keys).toEqual(expect.arrayContaining(asked.map((one) => one.key)))
  })
  test('what is no number of a tool counts as none, and an answer without choices as no answer', () => {
    const { keys } = choiceWith(questions, calls)
    expect(choicesIn(JSON.stringify({ choices: [{ n: 1, tool: 1 }, { n: 2, tool: 4_000 }] }), { keys }, questions)).toEqual([keys[0]!, null])
    expect(choicesIn('{"choices": [{"n": 1, "tool": 1}', { keys }, questions)).toBeNull()
  })
  test('counts how often each was right', () => {
    expect(rightOf([{ key: 'a', question: '', before: 'b', after: 'a' }, { key: 'b', question: '', before: 'b', after: 'b' }, { key: 'c', question: '', before: null, after: null }])).toEqual({ before: 1, after: 2, of: 3 })
  })
})
