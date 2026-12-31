/**
 * NXT-2: what is said before several models are asked (`offerOfSeveral`), and the question itself (`askSeveral`, `askAgain`).
 *
 * The question and its answer are those of the chat (`sendMessage`), with all that a chat checks. Only who answers is another one: an agent job
 * of the kind `several_answers`, which counts for the limits of the day, of the person's budget and of the work at once, and has a limit of its
 * own. The answer holds no money of its own, so that nothing counts twice.
 *
 * What it will cost is counted again when it is asked, from what the models will read, in place of believing what the page says.
 */
import type { OrgTx } from '@nexgile/db'
import { SEVERAL_ANSWERS_MODELS, SEVERAL_ANSWER_KEYS, type AgentChatMessageContext, type AgentChatModelChoice, type AgentChatReference, type SeveralAnswersHindrance, type SeveralAnswersOffer, type SeveralAnswersOfferBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { requireReadableContext, readableContext, type ContextReader } from '../agent-chat/context.ts'
import { isOnHosted, MODEL_NOT_ALLOWED } from '../agent-chat/models.ts'
import { checkedReferences, type StoredReference } from '../agent-chat/references.ts'
import { invalid, sendMessage, type ChatActor, type SendOptions, type SentMessage } from '../agent-chat/service.ts'
import { ownChat, readMessages, type AgentChatMessageRow } from '../agent-chat/store.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { SEVERAL_ANSWERS_FLAG, SEVERAL_KIND } from './names.ts'
import type { SeveralEnv } from './env.ts'
import { chosenAmong, modelsOnOffer, usualModels, type OnOffer } from './models.ts'
import { learnedFactor, mostOfSeveral, priceOfOne, priceOfSeveral, pricedModels, type NamedPrice } from './price.ts'
import { collectSources, type QuestionAsked } from './sources.ts'
import { insertSeveral, isOver, readSeveral, type AskedModel } from './store.ts'

export function requireOn(env: SeveralEnv, orgId: string, userId: string): void {
  if (!env.isOn({ orgId, userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: SEVERAL_ANSWERS_FLAG } })
}

interface Asked {
  text: string
  context: AgentChatMessageContext | null
  references: readonly StoredReference[]
  before: readonly AgentChatMessageRow[]
}

interface Counted {
  onOffer: OnOffer
  hindrance: SeveralAnswersHindrance | null
  /** Those that are asked, the strongest first. */
  models: OnOffer['models']
  /** As its length says, and put right by what the last ones cost. */
  counted: NamedPrice
  named: NamedPrice
  factor: number
  chars: number
  mostUsd: number
}

const NO_PRICE: NamedPrice = { each: [], all: null, one: null }
const times = (n: number | null, factor: number) => (n === null ? null : Math.round(n * factor * 1e4) / 1e4)

async function hindranceOf(env: SeveralEnv, tx: OrgTx, projectId: string, models: OnOffer['models']): Promise<SeveralAnswersHindrance | null> {
  const [person] = await tx.named('specs.several_answers.no_guest')<{ member: boolean }>`select public.no_guest() as member`
  if (!person?.member) return 'guest'
  if (await isOnHosted(tx, projectId, env.hostedModel)) return 'nexgile_model'
  return models.length >= SEVERAL_ANSWERS_MODELS.least ? null : models.length === 1 ? 'one_model' : 'no_ai_connection'
}

/** Who would answer, and what it costs. `chosen` null: those that are asked when nobody chooses. */
async function countSeveral(env: SeveralEnv, orgId: string, who: { userId: string; projectId: string }, asked: Asked, chosen: readonly AgentChatModelChoice[] | null): Promise<Counted> {
  const first = await env.db.withOrg(
    orgId,
    async (tx) => {
      const onOffer = await modelsOnOffer(tx, who.projectId)
      return { onOffer, hindrance: await hindranceOf(env, tx, who.projectId, onOffer.models), factor: await learnedFactor(tx) }
    },
    { userId: who.userId, name: 'specs.several_answers.offer' },
  )
  const { onOffer, hindrance, factor } = first
  const mostUsd = env.jobs().config.jobMaxCostUsd
  if (hindrance) return { onOffer: { ...onOffer, models: [] }, hindrance, models: [], counted: NO_PRICE, named: NO_PRICE, factor, chars: 0, mostUsd }
  const models = chosen === null ? usualModels(onOffer.models) : takenOf(onOffer, chosen)
  const { asked: question } = await collectSources(env, orgId, { ...asked, ...who, connections: models.map((m) => m.connection), question: null } satisfies QuestionAsked)
  const chars = question.sources.reduce((n, s) => n + s.text.length + s.name.length + 60, question.question.length + question.before.reduce((n, m) => n + m.text.length, 0))
  const counted = priceOfSeveral(pricedModels(onOffer.offer, models), chars)
  const named = { each: counted.each.map((n) => times(n, factor)), all: times(counted.all, factor), one: times(counted.one, factor) }
  return { onOffer, hindrance, models, counted, named, factor, chars, mostUsd: mostOfSeveral(named.all, mostUsd) }
}

/** The chosen ones, the strongest first. 400 for one that is not on offer, for one twice, and for fewer than two. */
function takenOf(onOffer: OnOffer, chosen: readonly AgentChatModelChoice[]): OnOffer['models'] {
  const found = chosenAmong(onOffer, chosen)
  found.forEach((m, i) => {
    if (m === null) throw invalid(`body.several.models[${i}]`, MODEL_NOT_ALLOWED)
    // over two connections it is still one model, and one opinion
    if (found.indexOf(m) !== i) throw invalid(`body.several.models[${i}]`, 'is the same model as another one')
  })
  return onOffer.models.filter((m) => found.includes(m))
}

export async function offerOfSeveral(env: SeveralEnv, orgId: string, userId: string, projectId: string, body: SeveralAnswersOfferBody): Promise<SeveralAnswersOffer> {
  requireOn(env, orgId, userId)
  const reader = readerOf(env, orgId, userId, projectId)
  const about = await env.db.withOrg(
    orgId,
    async (tx) => {
      if (body.context) await requireReadableContext(tx, reader, body.context)
      return { context: body.context ?? null, references: body.references?.length ? await checkedReferences(tx, reader, body.references) : [] }
    },
    { userId, areas: true, name: 'specs.several_answers.offer_about' },
  )
  const { onOffer, hindrance, models, factor, chars, named, mostUsd } = await countSeveral(env, orgId, { userId, projectId }, { text: body.text ?? '', ...about, before: [] }, body.models?.length ? body.models : null)
  return {
    hindrance,
    // one that is not asked costs what it would as one of as many
    models: pricedModels(onOffer.offer, onOffer.models).map(({ connection, model, price }, i) => ({
      connection, model, connectionName: onOffer.models[i]!.connectionName, isAsked: models.includes(onOffer.models[i]!), costUsd: times(priceOfOne({ price }, Math.max(models.length, SEVERAL_ANSWERS_MODELS.least), chars), factor),
    })),
    costUsd: named.all, oneUsd: named.one, mostUsd,
  }
}

const readerOf = (env: SeveralEnv, orgId: string, userId: string, projectId: string): ContextReader => ({
  userId, projectId, knowledgeOn: env.flagEnabled('specs.knowledge', { orgId, userId }), testsOn: env.flagEnabled('specs.tests', { orgId, userId }), ownArea: true,
})

// ── the question ────────────────────────────────────────────────────────────

export type SeveralSend = Omit<SendOptions, 'answers' | 'skillId' | 'delivery' | 'planOnly' | 'task' | 'answerer'>

/** Stores the question in the chat, with an answer that the chosen models give together. */
export async function askSeveral(env: SeveralEnv, orgId: string, actor: ChatActor, chatId: string, text: string, opts: SeveralSend, chosen: readonly AgentChatModelChoice[]): Promise<SentMessage> {
  const { userId } = actor
  requireOn(env, orgId, userId)
  const about = await env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, userId)
      const reader = readerOf(env, orgId, userId, chat.projectId)
      const context = opts.context === undefined ? (chat.context && (await readableContext(tx, reader, chat.context)) ? chat.context : null) : opts.context
      if (opts.context) await requireReadableContext(tx, reader, opts.context)
      return { projectId: chat.projectId, context, references: opts.references?.length ? await checkedReferences(tx, reader, opts.references) : [], before: await readMessages(tx, chat.id) }
    },
    { userId, areas: true, name: 'specs.several_answers.ask' },
  )
  const { projectId, ...asked } = about
  const { hindrance, models, counted, named, mostUsd } = await countSeveral(env, orgId, { userId, projectId }, { text, ...asked }, chosen)
  if (hindrance) throw invalid('body.several.models', MODEL_NOT_ALLOWED)
  const answering = models.map((m, i): AskedModel => ({ key: SEVERAL_ANSWER_KEYS[i]!, connection: m.connection, connectionName: m.connectionName, model: m.model }))
  return sendMessage(env.chats(), orgId, actor, chatId, text, {
    ...opts,
    async answerer(tx, { questionId, answerId, at }) {
      const id = Bun.randomUUIDv7()
      const job = await createAgentJobWith(env.jobs(), tx, { projectId, kind: SEVERAL_KIND, requestedBy: userId, source: 'person', maxCostUsd: mostUsd, several: { severalId: id, models: answering.length }, ...(actor.meta ? { meta: actor.meta } : {}) })
      await insertSeveral(tx, { id, projectId, messageId: answerId, questionId, requestedBy: userId, models: answering, agentJobId: job.id, countedUsd: counted.all, namedUsd: named.all, maxCostUsd: mostUsd }, at)
    },
  })
}

/** What a stored question pointed at, as far as the person may still read it. */
async function referencesOf(tx: OrgTx, reader: ContextReader, stored: readonly StoredReference[]): Promise<AgentChatReference[]> {
  const out: AgentChatReference[] = []
  for (const ref of stored) {
    const asked: AgentChatReference = ref.kind === 'document' ? { kind: 'document', id: ref.id, ...(ref.headingId ? { headingId: ref.headingId } : {}), ...(ref.passageText ? { passage: ref.passageText } : {}) } : { kind: ref.kind, id: ref.id }
    try {
      await checkedReferences(tx, reader, [asked])
      out.push(asked)
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== 'not_found') throw err
    }
  }
  return out
}

/** The same question once more, of the same models: of those that are still on offer, and of the usual ones when fewer than two are. */
export async function askAgain(env: SeveralEnv, orgId: string, actor: ChatActor, severalId: string): Promise<SentMessage> {
  const { userId } = actor
  requireOn(env, orgId, userId)
  const { chatId, text, context, references, models } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readSeveral(tx, { id: severalId })
      if (!row) throw new ApiError('not_found')
      const chat = await ownChat(tx, row.chatId, userId)
      if (!isOver(row.state)) throw new ApiError('turn_in_progress', 'The models are still answering.')
      const question = (await readMessages(tx, chat.id)).find((m) => m.id === row.questionId)
      if (!question) throw new ApiError('not_found')
      const reader = readerOf(env, orgId, userId, chat.projectId)
      const onOffer = await modelsOnOffer(tx, chat.projectId)
      const left = chosenAmong(onOffer, row.models).filter((m) => m !== null)
      const about = question.context === undefined ? chat.context : question.context
      return {
        chatId: chat.id, text: question.text, context: about && (await readableContext(tx, reader, about)) ? about : null, references: await referencesOf(tx, reader, question.references),
        models: left.length >= SEVERAL_ANSWERS_MODELS.least ? left : usualModels(onOffer.models),
      }
    },
    { userId, areas: true, name: 'specs.several_answers.again' },
  )
  return askSeveral(env, orgId, actor, chatId, text, { context, references }, models)
}
