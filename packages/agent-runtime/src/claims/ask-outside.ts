/** Asks a model outside of a run whether sources say the sentences: for a text that somebody tries, and for a judge. In a run, the step of the agent asks. */
import type { ModelClient, ModelMessage } from '../contracts/index.ts'
import type { AskModel } from './hold-answer.ts'

export interface OutsideQuestion {
  areaId: string
  role: string
  /** What a connection of a model needs before this text goes there. */
  labels?: readonly string[]
  onCost?(usd: string): void
}

export function askOutside(models: Pick<ModelClient, 'call'>, { areaId, role, labels, onCost }: OutsideQuestion, signal?: AbortSignal): AskModel {
  return async (_nth, { instructions, text, before, mostTokens }) => {
    const messages: ModelMessage[] = [{ role: 'user', text }, ...(before ? [{ role: 'assistant' as const, text: before.answer, toolCalls: [], vendor: null }, { role: 'user' as const, text: before.message }] : [])]
    const answer = await models.call({ areaId, releaseDigest: '', role, instructions, messages, tools: [], maxOutputTokens: mostTokens, ...(labels?.length && { labels }) }, signal)
    onCost?.(answer.costUsd ?? '0')
    return answer.kind === 'failed' ? { problem: answer.code } : { text: answer.message.text }
  }
}
