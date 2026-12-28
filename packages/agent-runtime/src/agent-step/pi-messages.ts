/** Turns a saved answer of the `ModelClient` into the message that Pi's loop reads. */

import { type AssistantMessage, type AssistantMessageEventStream, createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { ModelAnswer, ModelMessage, ModelToolCall } from '../contracts/index.ts'

/** Pi asks for a model with a price and a size. The `ModelClient` knows both, so these numbers are never used. */
export const LOOP_MODEL = {
  id: 'agent-runtime',
  name: 'agent-runtime',
  api: 'agent-runtime',
  provider: 'agent-runtime',
  baseUrl: '',
  reasoning: false,
  input: ['text' as const],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: Number.MAX_SAFE_INTEGER,
  maxTokens: Number.MAX_SAFE_INTEGER,
}

const NO_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}

export type Answer = Extract<ModelMessage, { role: 'assistant' }>
export type AnswerEnd = Exclude<Extract<ModelAnswer, { kind: 'answer' }>['ended'], 'enough'>

export function answerStream(answer: Answer, ended: AnswerEnd): AssistantMessageEventStream {
  const reason = ended === 'finished' ? 'stop' : ended === 'tool_calls' ? 'toolUse' : 'length'
  const text = answer.text === '' ? [] : [{ type: 'text' as const, text: answer.text }]
  return finished({ ...emptyMessage(), content: [...text, ...answer.toolCalls.map(toPi)], stopReason: reason }, reason)
}

/** Ends Pi's loop without an answer: a limit was reached, or the run is over. */
export function endedStream(): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream()
  stream.push({ type: 'error', reason: 'error', error: { ...emptyMessage(), stopReason: 'error', errorMessage: 'ended' } })
  return stream
}

/**
 * Gives every tool call an id of its own in the whole step, and adds it to `used`. Some models repeat an id or leave
 * it out; two results with one id would be mixed up, and a provider refuses the next request. OpenAI's newer API has two
 * ids, which come as `call_1|fc_1`: a result names only the first one.
 */
export function withUniqueCallIds(calls: readonly ModelToolCall[], used: ReadonlySet<string>): ModelToolCall[] {
  const named = (callId: string): string => callId.split('|')[0]!
  const seen = new Set([...used].map(named))
  return calls.map((call) => {
    let { callId } = call
    for (let next = seen.size + 1; named(callId) === '' || seen.has(named(callId)); next++) callId = `call_${next}`
    seen.add(named(callId))
    return callId === call.callId ? call : { ...call, callId }
  })
}

function finished(message: AssistantMessage, reason: 'stop' | 'toolUse' | 'length'): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream()
  stream.push({ type: 'start', partial: message })
  stream.push({ type: 'done', reason, message })
  return stream
}

function emptyMessage(): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: LOOP_MODEL.api,
    provider: LOOP_MODEL.provider,
    model: LOOP_MODEL.id,
    usage: NO_USAGE,
    stopReason: 'stop',
    timestamp: 0,
  }
}

function toPi(call: ModelToolCall): AssistantMessage['content'][number] {
  return {
    type: 'toolCall',
    id: call.callId,
    name: call.name,
    arguments: call.input,
    ...(call.inputProblem === undefined ? {} : { argumentsError: call.inputProblem }),
  }
}
