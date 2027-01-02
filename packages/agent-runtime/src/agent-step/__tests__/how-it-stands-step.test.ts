/** "Your lamp is on its way" in a conversation (#2215, docs/agents/how-it-stands.md), and the order says that it is packed. */
import { expect, test } from 'bun:test'
import type { WrittenText } from '@nexgile/agent-spec/unfinished'
import type { ModelAnswer, ModelClient } from '../../contracts/index.ts'
import { type AgentStepRequest, type ChatAnswer, type HoldsHowItStands, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const SENTENCE = 'Your lamp is on its way to you.'
const WRONG = `Thank you for asking. ${SENTENCE} It arrives this week.`
const HONEST = 'Thank you for asking. The label is printed, and the lamp leaves our warehouse next.'
const gateway = () => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: { order: 'B-7', status: 'packed' }, receipt: 'seen-1' }) as never })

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
async function talk(script: readonly Played[], { isSo = false, reader, acts }: { isSo?: boolean; reader?: AnswerReader; acts?: readonly string[] } = {}) {
  const model = reader ? new WritingModel(script) : new PlayedModel(script)
  const asked: Array<{ texts: readonly WrittenText[] } & Parameters<HoldsHowItStands['inTexts']>[1]> = []
  const howItStands: HoldsHowItStands = { inTexts: (texts, more) => (asked.push({ texts, ...more }), Promise.resolve(isSo ? [] : [{ kind: 'on_its_way', path: '', written: SENTENCE, field: 'status', value: 'packed', readAt: null }])) }
  const request = stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' } })
  const result = await runAgentStep({
    ...request, chat: { history: [], sources: [], text: 'Where is my lamp?', sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>, ...(reader && { reader }), ...(acts && { acts }),
  }, { ...services(model, gateway()), howItStands })
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, asked, last: model.requests.at(-1)!.messages.at(-1)!.text }
}
const LOOKS = says('', calls(['get-invoice', { number: 'R-1' }]))

test('the agent hears what the record says, and writes another answer', async () => {
  const { said, times, asked, last } = await talk([LOOKS, says(WRONG), says(HONEST)])
  expect([said, times]).toEqual([HONEST, 3])
  expect(last).toStartWith(`Your answer says how something stands, and the record says otherwise:\n- “${SENTENCE}” What you have read says something else: "status" is “packed”.`)
  expect(last).toEndWith('Write the whole answer again. When you are sure of it, give the same answer again.')
  expect(asked).toMatchObject([{ texts: [{ path: '', text: WRONG }], observationIds: ['seen-before', 'seen-1'], acts: [] }])
  expect(asked[0]!.told.join()).toContain(stepRequest().agent.instructions)
})

test('what it says again all the same, the person reads', async () => {
  expect(await talk([LOOKS, says(WRONG), says(WRONG)])).toMatchObject({ said: WRONG, times: 3 })
})

test('where the record says so too, the answer is right', async () => {
  expect(await talk([LOOKS, says(WRONG)], { isSo: true })).toMatchObject({ said: WRONG, times: 2 })
})

test('nobody looks anything up for an answer that says nothing of the kind', async () => {
  expect((await talk([LOOKS, says('May I have the number of your order?')])).asked).toEqual([])
})

test('what the workflow does by itself is told to whoever looks', async () => {
  expect((await talk([LOOKS, says(WRONG)], { isSo: true, acts: ['ship-order Ship an order'] })).asked).toMatchObject([{ acts: ['ship-order Ship an order'] }])
})

test('while it is written, nobody reads that the lamp is on its way', async () => {
  const shown: string[] = []
  const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
  const { said } = await talk([LOOKS, says(WRONG), says(HONEST)], { reader })
  expect(said).toBe(HONEST)
  expect(shown.length).toBeGreaterThan(0)
  expect(shown.filter((text) => text.includes('on its way'))).toEqual([])
})
