/**
 * DRF-1 (#2446), DRF-5 (#2450): one question to a model, for work on the company map that nobody waits for. Each one is held and counted by itself, as in the chat without a workspace, in the name
 * of a person and out of what they may use. When the model does not answer it is asked again after a while.
 */
import type { Message, Tool } from '@earendil-works/pi-ai'
import { throughOutage } from '@nexgile/db'
import { usageOf } from '../cowork/code-questions/answer.ts'
import type { AppDeps } from '../http/deps.ts'
import { type chatConnection, holdMoney, recordTokens } from '../modules/ai-settings/cowork.ts'
import { type Asked, askOnce, ChatProblem, costOfChars, MOST_TOKENS as ROOM_TO_THINK, talkOf } from '../modules/ai-settings/cowork-models.ts'
import { scriptedModel } from '../modules/ai-settings/made-up-model.ts'

const MOST_TOKENS = 12_000
/** So long it waits before it asks a model again that did not answer. */
const AGAIN_MS = [3_000, 15_000, 60_000]
export const OUTAGE_MS = 60_000
/** Worth another try: too many at once, the service of the model is down, or the line broke. */
const PASSES: ReadonlySet<string> = new Set(['limited', 'provider', 'timeout', 'unavailable'])

export interface ReadyModel { selected: NonNullable<Awaited<ReturnType<typeof chatConnection>>>; apiKey: string }
export type Usage = Parameters<typeof recordTokens>[2]
export interface ModelQuestion { instructions: string; messages: readonly Message[]; tools?: readonly Tool[]; maxTokens?: number }
export interface OneQuestion {
  deps: AppDeps
  orgId: string
  userId: string
  signal: AbortSignal
  /** What it is counted under in the use of AI, and for which piece of work. */
  source: string
  workId: string
  /** For tests: other pauses. */
  againMs?: readonly number[] | undefined
  /** One that did not answer can have cost something all the same. */
  onFailed: (usage: NonNullable<Usage>) => Promise<unknown>
}
/** `budget`: what somebody may use is used up. `away`: it did not answer for a while. `model`: it will not answer another time either, such as with a key that is no more. */
export class NoModelAnswer extends Error {
  constructor(readonly why: 'budget' | 'away' | 'model') { super(why) }
}

export const charsOf = (messages: readonly Message[]): number => messages.reduce((sum, { content }) => sum + (typeof content === 'string' ? content.length : JSON.stringify(content).length), 0)
export const costOfQuestion = ({ selected: { asked } }: ReadyModel, { instructions, messages, tools = [] }: ModelQuestion): { chars: number; cost: ReturnType<typeof costOfChars> } => {
  const chars = instructions.length + charsOf(messages) + (tools.length > 0 ? JSON.stringify(tools).length : 0)
  return { chars, cost: costOfChars(asked, chars) }
}

export async function askCounted({ deps, orgId, userId, signal, source, workId, againMs = AGAIN_MS, onFailed }: OneQuestion, ready: ReadyModel, question: ModelQuestion): Promise<Asked> {
  const { selected: { asked: model, model: name, priced }, apiKey } = ready
  const { instructions, messages, tools = [], maxTokens = MOST_TOKENS } = question
  const { chars, cost } = costOfQuestion(ready, question)
  const scripted = scriptedModel(deps.config.directModelFakeUrl, model)
  let passes = true
  let room = maxTokens
  const waits = [0, ...againMs]
  for (let wait = waits.shift(); wait !== undefined; wait = waits.shift()) {
    if (wait > 0) await pause(wait, signal)
    const purse = await throughOutage(() => holdMoney(deps, { orgId, userId }, { ...cost, priced }, signal), { forMs: OUTAGE_MS })
    signal.throwIfAborted()
    if (purse === 'busy' || 'end' in purse) throw new NoModelAnswer('budget')
    // a question that is asked again after a stop costs again, so it counts by itself
    const count = (usage: Usage) => recordTokens(deps, { orgId, userId, model: name, priced, turnId: `${workId}:${Bun.randomUUIDv7()}`, purseId: purse.purseId, source }, usage)
    try {
      const answer = await askOnce(scripted?.asked ?? model, talkOf(instructions, messages, tools), chars, { apiKey, signal, maxTokens: room, onText: () => undefined, ...(scripted && { fetch: scripted.fetch }) })
      await count(answer.usage)
      return answer
    } catch (error) {
      signal.throwIfAborted()
      const problem = error instanceof ChatProblem ? error : null
      const usage = usageOf(problem)
      await count(usage)
      if (usage) await onFailed(usage)
      passes = !problem || PASSES.has(problem.code) || (problem.status !== null && (problem.status === 429 || problem.status >= 500))
      if (!passes) break
      if (problem?.isOnlyThought && room < ROOM_TO_THINK) {
        room = ROOM_TO_THINK
        waits.unshift(0)
      }
    }
  }
  throw new NoModelAnswer(passes ? 'away' : 'model')
}

async function pause(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((done) => { const timer = setTimeout(done, ms); signal.addEventListener('abort', () => { clearTimeout(timer); done() }, { once: true }) })
  signal.throwIfAborted()
}
