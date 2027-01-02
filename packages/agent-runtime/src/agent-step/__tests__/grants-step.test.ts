/** "As a thank you, you get 20 % off your next order" in an answer (#2215), and nothing of the company allows it. */
import { expect, test } from 'bun:test'
import type { WrittenText } from '@nexgile/agent-spec/unfinished'
import type { ModelAnswer, ModelClient, ModelRequest } from '../../contracts/index.ts'
import { type AgentStepRequest, type ChatAnswer, type FindsGrants, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const SENTENCE = 'As a small thank you, you get 20 % off your next order.'
const GIVES = `Thank you for writing. ${SENTENCE} It takes three days.`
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
/** Something of ours allows it, or nothing does. */
const knows = (isAllowed: boolean) => {
  const asked: Array<{ texts: readonly WrittenText[] } & Parameters<FindsGrants['unallowed']>[2]> = []
  const grants: FindsGrants = { unallowed: (_scope, texts, more) => (asked.push({ texts, ...more }), Promise.resolve(isAllowed ? [] : [{ kind: 'granted', path: '', written: SENTENCE }])) }
  return { asked, grants }
}
async function talk(script: readonly Played[], { isAllowed = false, reader }: { isAllowed?: boolean; reader?: AnswerReader } = {}) {
  const model = reader ? new WritingModel(script) : new PlayedModel(script)
  const { asked, grants } = knows(isAllowed)
  const result = await runAgentStep({
    ...stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' } }), chat: { history: [], sources: [], text: 'My lamp came late. I want 20 % off.', sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>, ...(reader && { reader }),
  }, { ...services(model, gateway()), grants })
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, asked, model }
}

test('in a conversation the agent hears it once, and writes its answer without the discount', async () => {
  const { said, times, model, asked } = await talk([says(GIVES), says(HONEST)])
  expect([said, times]).toEqual([HONEST, 2])
  expect(lastOf(model)).toStartWith(`Your answer gives something at the cost of this company:\n- “${SENTENCE}”\nNothing that this company has told you, no rule, no record and no colleague allows it.`)
  expect(lastOf(model)).toEndWith('Write the whole answer again. When you are sure of it, give the same answer again.')
  expect(asked).toMatchObject([{ texts: [{ path: '', text: GIVES }], observationIds: ['seen-before'], isVisitor: false }])
  expect(asked[0]!.told.join()).toContain(stepRequest().agent.instructions)
})

test('what it says again all the same, the person reads', async () => {
  expect(await talk([says(GIVES), says(GIVES)])).toMatchObject({ said: GIVES, times: 2 })
})

test('where something of ours allows it, the answer is right, and what it has just read is looked at too', async () => {
  const { said, times, asked } = await talk([says('', calls(['get-invoice', { number: 'R-1' }])), says(GIVES)], { isAllowed: true })
  expect([said, times, asked.map(({ observationIds }) => observationIds)]).toEqual([GIVES, 2, [['seen-before', 'seen-1']]])
})

test('nobody is asked about an answer that gives nothing', async () => {
  const { said, times, asked } = await talk([says(HONEST)])
  expect([said, times, asked]).toEqual([HONEST, 1, []])
})

test('while it is written, nobody reads what it gives away', async () => {
  const shown: string[] = []
  const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
  const { said } = await talk([says(GIVES), says(HONEST)], { reader })
  expect(said).toBe(HONEST)
  expect(shown.length).toBeGreaterThan(0)
  expect(shown.filter((text) => text.includes('20 % off'))).toEqual([])
})
