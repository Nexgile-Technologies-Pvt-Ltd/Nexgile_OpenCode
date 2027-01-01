/**
 * DRF-1 (#2446), DRF-3 (#2448): one question of a draft to its model, whoever asks it: the agent (agent.ts) or the reader of documents (papers.ts).
 *
 * Each question is held and counted by itself, as in the chat without a workspace. Before it is asked, what it costs at most has to fit under what the run may cost, with those that are on their
 * way at the same time. What a rule for messages keeps from models is taken out of everything that goes to one.
 */
import type { Message, Tool } from '@earendil-works/pi-ai'
import { type ModelReader, throughOutage } from '@nexgile/db'
import { usageOf } from '../../cowork/code-questions/answer.ts'
import { apiKeyOf, chatConnection, holdMoney, recordTokens } from '../../modules/ai-settings/cowork.ts'
import { type Asked, askOnce, ChatProblem, costOfChars, talkOf } from '../../modules/ai-settings/cowork-models.ts'
import { scriptedModel } from '../../modules/ai-settings/made-up-model.ts'
import { ownTexts } from '../../modules/message-rules/own-texts.ts'
import { type DraftWork, NoDraft } from './run.ts'
import * as store from './store.ts'

/** What every question to a model here is counted under in the use of AI. */
export const DRAFT_SOURCE = 'company_map_draft'
const MOST_TOKENS = 12_000
/** So long it waits before it asks a model again that did not answer. */
const AGAIN_MS = [3_000, 15_000, 60_000]
const OUTAGE_MS = 60_000
/** Worth another try: too many at once, the service of the model is down, or the line broke. */
const PASSES: ReadonlySet<string> = new Set(['limited', 'provider', 'timeout', 'unavailable'])

export interface Ready { selected: NonNullable<Awaited<ReturnType<typeof chatConnection>>>; apiKey: string }
/** Null: no model is connected any more, or not this one. */
export const readyModel = (work: DraftWork): Promise<Ready | null> => work.read('model', async (tx) => {
  const selected = await chatConnection(tx, work.run.about.modelId, { userId: work.userId })
  return selected && { selected, apiKey: await apiKeyOf(work.env.deps, tx, selected.row) }
})
/** As whom Knowledge knows the model: a label can keep a document from it. */
export const readerOf = ({ selected }: Ready): ModelReader => selected.row.id

/** What a rule takes out of a text before a model gets it, and puts back into what comes back. */
export interface Words { clean(text: string): Promise<string>; putBack(text: string): Promise<string> }
export async function wordsOf({ env: { deps }, orgId, userId, signal }: DraftWork): Promise<Words> {
  const rules = await throughOutage(() => ownTexts(deps, orgId, { userId }), { forMs: OUTAGE_MS })
  return {
    async clean(text) {
      const [cleaned] = (rules ? await rules.clean([text], signal) : [text]) ?? []
      if (cleaned === undefined) throw new NoDraft('rules')
      return cleaned
    },
    putBack: async (text) => (rules ? rules.putBack(text) : text),
  }
}

export interface ModelQuestion { instructions: string; messages: readonly Message[]; tools?: readonly Tool[]; maxTokens?: number }
/** `counted`: what it cost, to be written in the transaction that keeps the answer. */
export type ModelAnswer = Asked & { counted: Partial<store.Counted> }
/** `mostUsd`: what the run may have spent when this one is answered. Ends with a reason when there is no answer. */
export async function askModel(work: DraftWork, { selected, apiKey }: Ready, { instructions, messages, tools = [], maxTokens = MOST_TOKENS }: ModelQuestion, mostUsd = work.run.mostUsd): Promise<ModelAnswer> {
  const { env: { deps }, env, run, orgId, userId, signal } = work
  const { asked: model, model: name, priced } = selected
  const chars = instructions.length + charsOf(messages) + (tools.length > 0 ? JSON.stringify(tools).length : 0)
  const cost = costOfChars(model, chars)
  const spent = await work.read('spent', async (tx) => (await store.runById(tx, run.id))!.usd)
  if (priced && spent !== null && spent + work.onTheWay + cost.most > mostUsd) throw new NoDraft('money')
  const scripted = scriptedModel(deps.config.directModelFakeUrl, model)
  work.onTheWay += cost.most
  try {
    for (const wait of [0, ...(env.againMs ?? AGAIN_MS)]) {
      if (wait > 0) await pause(wait, signal)
      const purse = await throughOutage(() => holdMoney(deps, { orgId, userId }, { ...cost, priced }, signal), { forMs: OUTAGE_MS })
      signal.throwIfAborted()
      if (purse === 'busy' || 'end' in purse) throw new NoDraft('budget')
      // a question that is asked again after a stop costs again, so it counts by itself
      const turnId = `${run.id}:${Bun.randomUUIDv7()}`
      const count = (usage: Parameters<typeof recordTokens>[2]) => recordTokens(deps, { orgId, userId, model: name, priced, turnId, purseId: purse.purseId, source: DRAFT_SOURCE }, usage)
      try {
        const answer = await askOnce(scripted?.asked ?? model, talkOf(instructions, messages, tools), chars, { apiKey, signal, maxTokens, onText: () => undefined, ...(scripted && { fetch: scripted.fetch }) })
        await count(answer.usage)
        return { ...answer, counted: countedOf(answer.usage, priced) }
      } catch (error) {
        signal.throwIfAborted()
        const problem = error instanceof ChatProblem ? error : null
        const usage = usageOf(problem)
        await count(usage)
        if (usage) await work.save('failed_question', () => Promise.resolve(), countedOf(usage, priced))
        if (problem && !PASSES.has(problem.code) && !(problem.status !== null && (problem.status === 429 || problem.status >= 500))) break
      }
    }
  } finally { work.onTheWay -= cost.most }
  throw new NoDraft('model')
}
export const charsOf = (messages: readonly Message[]): number => messages.reduce((sum, { content }) => sum + (typeof content === 'string' ? content.length : JSON.stringify(content).length), 0)
const countedOf = (usage: { input: number; output: number; cacheRead: number; cacheWrite: number; cost: { total: number } } | null, priced: boolean): Partial<store.Counted> => ({
  model: 1, in: (usage?.input ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0), out: usage?.output ?? 0, usd: priced ? (usage?.cost.total ?? 0) : null,
})

async function pause(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((done) => { const timer = setTimeout(done, ms); signal.addEventListener('abort', () => { clearTimeout(timer); done() }, { once: true }) })
  signal.throwIfAborted()
}
