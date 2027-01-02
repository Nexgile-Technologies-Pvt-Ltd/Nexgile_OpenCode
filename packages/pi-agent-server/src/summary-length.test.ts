import { expect, test } from 'bun:test'
import { createAssistantMessageEventStream, type AssistantMessage } from '@earendil-works/pi-ai'
import { keepSummariesShort } from './summary-length.ts'

const usage = (input: number, output: number): AssistantMessage['usage'] => ({
  input, output, cacheRead: 10, cacheWrite: 0, totalTokens: input + output + 10, cost: { input: input / 1_000, output: output / 1_000, cacheRead: 0, cacheWrite: 0, total: (input + output) / 1_000 },
})
const model = { id: 'model-1', contextWindow: 100_000 } as never
const forSummary = { systemPrompt: 'You are a context summarization assistant. Do it.', messages: [{ role: 'user', content: 'Summarize.', timestamp: 1 }] } as never
const forWork = { systemPrompt: 'You are an agent.', messages: [{ role: 'user', content: 'Work.', timestamp: 1 }] } as never

/** A runtime whose model gives these answers, one after the other, and what was reported as used. */
function runtime(answers: { text?: string; stopReason?: string; usage: AssistantMessage['usage'] }[]) {
  const used: [string, number, number, number][] = []
  const asks = {
    streamSimple: () => {
      const { text = 'Short.', stopReason = 'stop', usage } = answers.shift()!
      const stream = createAssistantMessageEventStream()
      const message = { role: 'assistant', content: [{ type: 'text', text }], stopReason, usage } as never
      stream.push(stopReason === 'stop' ? { type: 'done', reason: 'stop', message } : { type: 'error', reason: stopReason as 'error', error: message })
      stream.end()
      return stream
    },
  }
  keepSummariesShort(asks as never, () => 100_000, () => {}, undefined, (id, { input, output, cost }) => { used.push([id, input, output, cost.total]) })
  return { used, ask: (context: never) => (asks.streamSimple as (...all: unknown[]) => ReturnType<typeof asks.streamSimple>)(model, context).result() }
}

test('what a summary used is reported once, with the second request of one that was too long', async () => {
  const one = runtime([{ usage: usage(1_000, 200) }])
  await one.ask(forSummary)
  expect(one.used).toEqual([['model-1', 1_000, 200, 1.2]])
  const two = runtime([{ text: 'What was read. '.repeat(4_000), usage: usage(1_000, 200) }, { usage: usage(500, 100) }])
  expect((await two.ask(forSummary)).usage.input).toBe(1_500)
  expect(two.used).toEqual([['model-1', 1_500, 300, 1.2 + 0.6]])
})

test.each(['error', 'aborted'])('also of one that ended with "%s": the model bills it all the same', async stopReason => {
  const { used, ask } = runtime([{ stopReason, usage: usage(1_000, 20) }])
  expect((await ask(forSummary)).stopReason as string).toBe(stopReason)
  expect(used).toEqual([['model-1', 1_000, 20, 1.02]])
})

test('an answer of the agent is none: its turn holds what it used', async () => {
  const { used, ask } = runtime([{ usage: usage(1_000, 200) }])
  await ask(forWork)
  expect(used).toEqual([])
})
