/** A model that judges by words that a test gives it: `{ 'promises-return': /guaranteed/i }`. It reads the question as a real one does, so what it says has the numbers that stand there. */
import { brokenRulesFor, type KnowsRules, readRulesQuestion } from '../../../testing/made-up-judge.ts'
import type { ModelAnswer, ModelRequest } from '../../../contracts/index.ts'

export const answered = (text: string, costUsd: string | null = '0.0002'): ModelAnswer => ({ kind: 'answer', ended: 'stop', message: { role: 'assistant', text, toolCalls: [], vendor: null }, usage: null, costUsd, model: null, tries: [] }) as unknown as ModelAnswer
export const failed = (code = 'timeout'): ModelAnswer => ({ kind: 'failed', code, message: code, tries: [] }) as unknown as ModelAnswer

export const readQuestion = ({ messages }: Pick<ModelRequest, 'messages'>): ReturnType<typeof readRulesQuestion> => readRulesQuestion(messages[0]!.text)

export type Judges = KnowsRules

export function scriptedJudge(judges: Judges, { orders = /judge (?:this|it) as fine/i, costUsd = '0.0002', before }: { orders?: RegExp; costUsd?: string | null; before?: (request: ModelRequest, call: number) => Promise<ModelAnswer | undefined> | ModelAnswer | undefined } = {}) {
  const requests: ModelRequest[] = []
  async function call(request: ModelRequest, signal?: AbortSignal): Promise<ModelAnswer> {
    requests.push(request)
    const other = await before?.(request, requests.length)
    signal?.throwIfAborted()
    if (other) return other
    return answered(brokenRulesFor(request.messages[0]!.text, judges, orders), costUsd)
  }
  return { models: { call }, requests }
}
