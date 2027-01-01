/**
 * DRF-1 (#2446), DRF-3 (#2448): one question of a draft to its model, whoever asks it: the agent (agent.ts) or the reader of documents (papers.ts).
 *
 * Each question is held and counted by itself, as in the chat without a workspace. Before it is asked, what it costs at most has to fit under what the run may cost, with those that are on their
 * way at the same time. What a rule for messages keeps from models is taken out of everything that goes to one.
 */
import { type DraftModelRequest, jsonIn } from '@nexgile/agent-ontology/from-sql'
import { type ModelReader, type OrgTx, throughOutage } from '@nexgile/db'
import type { CompanyMapDraftWhy } from '@nexgile/platform-client'
import { apiKeyOf, chatConnection } from '../../modules/ai-settings/cowork.ts'
import type { Asked } from '../../modules/ai-settings/cowork-models.ts'
import { ownTexts } from '../../modules/message-rules/own-texts.ts'
import { askCounted, costOfQuestion, type ModelQuestion, NoModelAnswer, OUTAGE_MS, type ReadyModel, type Usage } from '../one-question.ts'
import { type DraftWork, NoDraft } from './run.ts'
import * as store from './store.ts'

export { charsOf } from '../one-question.ts'

/** What every question to a model here is counted under in the use of AI. */
export const DRAFT_SOURCE = 'company_map_draft'
export type Ready = ReadyModel
/** Null: no model is connected any more, or not this one. */
export const readyModel = (work: DraftWork): Promise<Ready | null> => work.read('model', async (tx) => {
  const selected = await chatConnection(tx, work.run.about.modelId, { userId: work.userId })
  return selected && { selected, apiKey: await apiKeyOf(work.env.deps, tx, selected.row) }
})
/** As whom Knowledge knows the model: a label can keep a document from it. */
export const readerOf = ({ selected }: Ready): ModelReader => selected.row.id
/** What this person may open and this model may read. */
export const asReader = <T>(tx: OrgTx, ready: Ready, userId: string, read: () => Promise<T>): Promise<T> => tx.readForModel(readerOf(ready), () => tx.readFilesAs({ userId }, read))
/** What asks the model ends, and the rest of the run goes on. */
export const ENDS_ASKING: ReadonlySet<CompanyMapDraftWhy> = new Set(['money', 'budget', 'model', 'no_model', 'rules'])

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

/** `counted`: what it cost, to be written in the transaction that keeps the answer. */
export type ModelAnswer = Asked & { counted: Partial<store.Counted> }
/** `mostUsd`: what the run may have spent when this one is answered. Ends with a reason when there is no answer. */
export async function askForDraft(work: DraftWork, ready: Ready, question: ModelQuestion, mostUsd = work.run.mostUsd): Promise<ModelAnswer> {
  const { env: { deps, againMs }, run, orgId, userId, signal } = work
  const { priced } = ready.selected
  const { cost } = costOfQuestion(ready, question)
  const spent = await work.read('spent', async (tx) => (await store.runById(tx, run.id))!.usd)
  if (priced && spent !== null && spent + work.onTheWay + cost.most > mostUsd) throw new NoDraft('money')
  work.onTheWay += cost.most
  try {
    const answer = await askCounted({ deps, orgId, userId, signal, source: DRAFT_SOURCE, workId: run.id, againMs, onFailed: (usage) => work.save('failed_question', () => Promise.resolve(), countedOf(usage, priced)) }, ready, question)
    return { ...answer, counted: countedOf(answer.usage, priced) }
  } catch (error) {
    throw error instanceof NoModelAnswer ? new NoDraft(error.why === 'budget' ? 'budget' : 'model') : error
  } finally { work.onTheWay -= cost.most }
}
/** One question that is answered in a form. Null: nothing that could be read came back. */
export async function askForJson(work: DraftWork, ready: Ready, words: Words, request: DraftModelRequest, mostUsd = work.run.mostUsd): Promise<{ json: Record<string, unknown> | null; counted: ModelAnswer['counted'] }> {
  const instructions = `${request.instructions}\n\nThe schema of your answer:\n${JSON.stringify(request.answer)}`
  const { said, cut, counted } = await askForDraft(work, ready, { instructions, messages: [{ role: 'user', content: await words.clean(request.text), timestamp: work.env.now() }], maxTokens: request.maxOutputTokens }, mostUsd)
  const answer = said.content.flatMap((one) => (one.type === 'text' ? [one.text] : [])).join('')
  return { json: cut ? null : jsonIn(await words.putBack(answer)), counted }
}
const countedOf = (usage: Usage, priced: boolean): Partial<store.Counted> => ({
  model: 1, in: (usage?.input ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0), out: usage?.output ?? 0, usd: priced ? (usage?.cost.total ?? 0) : null,
})
