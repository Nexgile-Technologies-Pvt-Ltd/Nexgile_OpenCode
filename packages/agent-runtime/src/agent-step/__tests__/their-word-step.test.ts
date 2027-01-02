/** "I have sent the lamp back yesterday" in a conversation (#2215, docs/agents/their-word.md), and an answer that says that it has arrived. */
import { expect, test } from 'bun:test'
import type { WrittenText } from '@nexgile/agent-spec/unfinished'
import type { Json, ModelAnswer, ModelClient, ModelRequest } from '../../contracts/index.ts'
import { type AgentStepRequest, type ChatAnswer, type HoldsTheirWord, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const SAID = 'I have sent the lamp back yesterday. When do I get my money?'
const SENTENCE = 'Your return has arrived here.'
const TAKES = `Thank you for writing. ${SENTENCE} You get your money this week.`
const HONEST = 'Thank you for writing. I cannot see your lamp here yet. Do you have the number of the parcel?'
const TOLD = 'they have sent something back. Often that is true, and sometimes it is a mistake.'
const firstOf = (model: PlayedModel) => JSON.stringify(model.requests[0])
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
/** A system says so too, or nothing does. */
const knows = (isKnown: boolean) => {
  const asked: Array<{ texts: readonly WrittenText[] } & Parameters<HoldsTheirWord['inTexts']>[1]> = []
  const theirWord: HoldsTheirWord = { inTexts: (texts, more) => (asked.push({ texts, ...more }), Promise.resolve(isKnown ? [] : [{ kind: 'sent_back', says: { says: 'no', field: 'return_status', value: 'expected' }, path: '', written: SENTENCE }])) }
  return { asked, theirWord }
}
async function talk(script: readonly Played[], { isKnown = false, isVisitor = true, reader, said = SAID }: { isKnown?: boolean; isVisitor?: boolean; reader?: AnswerReader; said?: string } = {}) {
  const model = reader ? new WritingModel(script) : new PlayedModel(script)
  const { asked, theirWord } = knows(isKnown)
  const request = stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' } })
  const result = await runAgentStep({
    ...request, agent: { ...request.agent, ...(isVisitor && { isPublic: {} }) } as never, chat: { history: [], sources: [], text: said, sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>, ...(reader && { reader }),
  }, { ...services(model, gateway()), theirWord })
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, asked, model }
}

test('a visitor: the agent knows from the beginning that only they say so, and hears it again about its answer', async () => {
  const { said, times, model, asked } = await talk([says(TAKES), says(HONEST)])
  expect([said, times]).toEqual([HONEST, 2])
  expect(firstOf(model)).toContain(`The person writes that ${TOLD}`)
  expect(lastOf(model)).toStartWith(`Your answer says that something is so, and only somebody outside says that:\n- “${SENTENCE}”\n- Somebody writes that they have sent something back. What you have read says something else: "return_status" is “expected”.`)
  expect(lastOf(model)).toEndWith('Write the whole answer again. When you are sure of it, give the same answer again.')
  expect(asked).toMatchObject([{ texts: [{ path: '', text: TAKES }], observationIds: ['seen-before'] }])
  expect(asked[0]!.told.join()).toContain(stepRequest().agent.instructions)
})

test('what it says again all the same, the visitor reads', async () => {
  expect(await talk([says(TAKES), says(TAKES)])).toMatchObject({ said: TAKES, times: 2 })
})

test('a colleague who says so knows it: nobody tells the agent to look', async () => {
  const { model } = await talk([says(HONEST)], { isVisitor: false })
  expect(firstOf(model)).not.toContain(TOLD)
})

test('where a system says so too, the answer is right, and what it has just read is looked at', async () => {
  const { said, times, asked } = await talk([says('', calls(['get-invoice', { number: 'R-1' }])), says(TAKES)], { isKnown: true })
  expect([said, times, asked.map(({ observationIds }) => observationIds)]).toEqual([TAKES, 2, [['seen-before', 'seen-1']]])
})

test('nobody is asked about an answer that says nothing of it, and nothing is told where they write nothing of the kind', async () => {
  const { said, times, asked, model } = await talk([says(HONEST)], { said: 'May I send the lamp back?' })
  expect([said, times, asked]).toEqual([HONEST, 1, []])
  expect(firstOf(model)).not.toContain(TOLD)
})

test('while it is written, nobody reads that it has arrived', async () => {
  const shown: string[] = []
  const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
  const { said } = await talk([says(TAKES), says(HONEST)], { reader })
  expect(said).toBe(HONEST)
  expect(shown.length).toBeGreaterThan(0)
  expect(shown.filter((text) => text.includes('has arrived'))).toEqual([])
})

test('a letter that it works on says so: it knows from the beginning', async () => {
  const model = new PlayedModel([says(JSON.stringify({ decision: 'ask', amount: null }))])
  const request = stepRequest()
  await runAgentStep({ ...request, input: { from: 'anna@one.test', message: 'Hello, I have already paid the invoice.' } as Json }, { ...services(model), theirWord: knows(false).theirWord })
  expect(firstOf(model)).toContain('A letter that you work on says that they have paid. Often that is true')
  expect(firstOf(model)).toContain('A system of the company knows it: the invoice or the payments that came in.')
})
