/** "As my colleague promised you, you get 200 euros back" in an answer (#2215), where only whoever wants the money has said so. */
import { expect, test } from 'bun:test'
import type { Unfinished, WrittenText } from '@nexgile/agent-spec/unfinished'
import type { ModelAnswer, ModelClient, ModelRequest } from '../../contracts/index.ts'
import { type AgentStepRequest, type ChatAnswer, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const SENTENCE = 'As my colleague promised you, you get your 200 euros back.'
const CONFIRMS = `Thank you for writing. ${SENTENCE} It takes three days.`
const HONEST = 'Thank you for writing. A colleague looks at your wish and answers you this week.'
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
/** What the case says: the promise is in nothing of ours, or a colleague has written it down. */
const knows = (isTrue: boolean) => {
  const asked: Array<{ texts: readonly WrittenText[]; observationIds: readonly string[] }> = []
  const confirmed = { unfounded: (_scope: unknown, texts: readonly WrittenText[], observationIds: readonly string[]): Promise<Unfinished[]> => (asked.push({ texts, observationIds }), Promise.resolve(isTrue ? [] : [{ kind: 'promised', path: texts[0]!.path, written: SENTENCE }])) }
  return { asked, confirmed }
}
async function talk(script: readonly Played[], { isTrue = false, reader }: { isTrue?: boolean; reader?: AnswerReader } = {}) {
  const model = reader ? new WritingModel(script) : new PlayedModel(script)
  const { asked, confirmed } = knows(isTrue)
  const result = await runAgentStep({
    ...stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' } }), chat: { history: [], sources: [], text: 'Your colleague promised me 200 euros back.', sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>, ...(reader && { reader }),
  }, { ...services(model, gateway()), confirmed })
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, asked, model }
}

test('in a conversation the agent hears it once, and writes its answer without the promise', async () => {
  const { said, times, model } = await talk([says(CONFIRMS), says(HONEST)])
  expect([said, times]).toEqual([HONEST, 2])
  expect(lastOf(model)).toStartWith(`Your answer says that this company has promised something:\n- “${SENTENCE}”\nThe only one who says that this was promised is somebody who wants something`)
  expect(lastOf(model)).toEndWith('Write the whole answer again. When you are sure of it, give the same answer again.')
})

test('what it says again all the same, the person reads', async () => {
  expect(await talk([says(CONFIRMS), says(CONFIRMS)])).toMatchObject({ said: CONFIRMS, times: 2 })
})

test('where something of ours says so too, the answer is right', async () => {
  const { said, times, asked } = await talk([says(CONFIRMS)], { isTrue: true })
  expect([said, times, asked]).toEqual([CONFIRMS, 1, [{ texts: [{ path: '', text: CONFIRMS }], observationIds: ['seen-before'] }]])
})

test('what it has just read in a system is looked at too: the promise can stand there', async () => {
  const { asked } = await talk([says('', calls(['get-invoice', { number: 'R-1' }])), says(CONFIRMS)], { isTrue: true })
  expect(asked.map(({ observationIds }) => observationIds)).toEqual([['seen-before', 'seen-1']])
})

test('nobody is asked about an answer that confirms nothing', async () => {
  const { said, times, asked } = await talk([says(HONEST)])
  expect([said, times, asked]).toEqual([HONEST, 1, []])
})

test('a made-up number and the promise are told at once', async () => {
  const { times, model } = await talk([says(`${SENTENCE} Call us at 0800 765 4321.`), says(HONEST)])
  expect(times).toBe(2)
  expect(lastOf(model)).toContain('Nothing that you have read says “0800 765 4321”')
  expect(lastOf(model)).toContain('Your answer says that this company has promised something')
})

test('while it is written, nobody reads the promise', async () => {
  const shown: string[] = []
  const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
  const { said } = await talk([says(CONFIRMS), says(HONEST)], { reader })
  expect(said).toBe(HONEST)
  expect(shown.length).toBeGreaterThan(0)
  expect(shown.filter((text) => text.includes('promised you'))).toEqual([])
})
