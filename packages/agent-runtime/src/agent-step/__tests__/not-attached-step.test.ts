/** "Thank you for the photo" in an answer (#2215), where somebody only says that it is attached, and nothing came. */
import { expect, test } from 'bun:test'
import type { ModelAnswer, ModelClient, ModelRequest } from '../../contracts/index.ts'
import type { NotAttachedLetter } from '../../not-attached/letters.ts'
import { type AgentStepRequest, type ChatAnswer, type FindsNotAttached, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const LETTER = 'My lamp is broken. I have attached a photo of it.'
const SENTENCE = 'Thank you for the photo, the crack is clear to see.'
const SEES = `Hello Anna. ${SENTENCE} You get a new lamp.`
const HONEST = 'Hello Anna. Your photo did not arrive here. Please send it again.'
const HEADING = '# A file that did not come'
const lastOf = (model: PlayedModel) => (model.requests.at(-1) as ModelRequest).messages.at(-1)!.text
const gateway = () => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: { number: 'R-1' }, receipt: 'seen-1' }) as never })

/** Writes its answer in pieces, as the models of vendors do. */
class WritingModel extends PlayedModel {
  override async call(...[request, signal, watch]: Parameters<ModelClient['call']>): Promise<ModelAnswer> {
    const answer = await super.call(request, signal)
    for (const piece of (answer.kind === 'answer' && watch && answer.message.text.match(/.{1,6}/gsu)) || []) {
      watch!.text(piece)
      await Bun.sleep(8)
    }
    return answer
  }
}
/** What the case has: a file of before, or none. */
const knows = (hasFile: boolean) => {
  const asked: Array<{ known: readonly NotAttachedLetter[] | undefined; texts: string[]; read: readonly string[] }> = []
  const looked: boolean[] = []
  const notAttached: FindsNotAttached = {
    stillWithout: (letters, { isTalk }) => (looked.push(isTalk), Promise.resolve(hasFile ? [] : letters.map(({ sentence }) => sentence))),
    inTexts: (texts, { known, observationIds }) => (asked.push({ known, texts: texts.map(({ text }) => text), read: observationIds }), Promise.resolve(hasFile || !known?.length ? [] : [{ kind: 'not_attached', path: '', written: SENTENCE }])),
  }
  return { asked, looked, notAttached }
}
async function talk(script: readonly Played[], { hasFile = false, text = LETTER, history = [], reader }: { hasFile?: boolean; text?: string; history?: Array<{ by: 'person' | 'agent'; text: string }>; reader?: AnswerReader } = {}) {
  const model = reader ? new WritingModel(script) : new PlayedModel(script)
  const { asked, looked, notAttached } = knows(hasFile)
  const result = await runAgentStep({
    ...stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' } }),
    chat: { history: history.map((one) => ({ ...one, sentAt: '2027-01-04T08:00:00Z' })), sources: [], text, sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>, ...(reader && { reader }),
  }, { ...services(model, gateway()), notAttached })
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, asked, looked, model, told: (model.requests[0] as ModelRequest).instructions }
}

test('in a conversation the agent knows from the beginning that no file came, and asks for it', async () => {
  const { said, times, told, looked, asked } = await talk([says(HONEST)])
  expect([said, times, looked, asked]).toEqual([HONEST, 1, [true], []])
  expect(told).toContain(`${HEADING}\n\nThe person writes that something is attached, and you do not have it.`)
})

test('it thanks for the photo all the same: it hears it once, and writes another answer', async () => {
  const { said, times, model } = await talk([says(SEES), says(HONEST)])
  expect([said, times]).toEqual([HONEST, 2])
  expect(lastOf(model)).toStartWith(`Your answer reads as if you had seen what they have attached:\n- “${SENTENCE}”\nTheir letter says that something is attached, and nothing came with it.`)
  expect(lastOf(model)).toEndWith('Write the whole answer again. When you are sure of it, give the same answer again.')
})

test('what it says again all the same, the person reads', async () => {
  expect(await talk([says(SEES), says(SEES)])).toMatchObject({ said: SEES, times: 2 })
})

test('they said it in a message of before', async () => {
  // a model in these tests goes on behind what the agent has said before
  const { told, asked } = await talk([says(''), says(SEES), says(HONEST)], { text: 'So what about my lamp?', history: [{ by: 'person', text: LETTER }, { by: 'agent', text: 'I have attached the form.' }] })
  expect(told).toContain(HEADING)
  expect(asked[0]!.known!.map(({ sentence }) => sentence)).toEqual(['I have attached a photo of it.'])
})

test('a file came with a message of before: it is the one that they mean', async () => {
  const { told, said, times } = await talk([says(SEES)], { hasFile: true })
  expect(told).not.toContain(HEADING)
  expect([said, times]).toEqual([SEES, 1])
})

test('what it has just read is looked at too: the file can have come with it', async () => {
  const { asked } = await talk([says('', calls(['get-invoice', { number: 'R-1' }])), says(SEES), says(HONEST)])
  expect(asked.map(({ read }) => read)).toEqual([['seen-before', 'seen-1']])
})

test('nobody is asked where nobody speaks of a file', async () => {
  const { looked, asked, told } = await talk([says('Hello Anna. What is your number?')], { text: 'My lamp is broken.' })
  expect([looked, asked]).toEqual([[], []])
  expect(told).not.toContain(HEADING)
})

test('while it is written, nobody reads the thanks', async () => {
  const shown: string[] = []
  const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
  const { said } = await talk([says(SEES), says(HONEST)], { reader })
  expect(said).toBe(HONEST)
  expect(shown.length).toBeGreaterThan(0)
  expect(shown.filter((text) => text.includes('for the photo'))).toEqual([])
})
