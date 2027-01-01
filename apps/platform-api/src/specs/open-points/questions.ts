/**
 * REG-4: the questions of a chat with the agent (GRN-2's cards) that nobody answered, kept as assumptions with one press:
 * each question is a title, and the answer the agent recommended is what the team goes on with, because that is what
 * the agent works with once a card is skipped.
 *
 * Only the chat's own person sees it, so only they keep its questions. A question that an assumption of the project asks
 * already is not kept twice; one that the agent proposed meanwhile is accepted. The agent shortens the questions of its
 * cards when it proposes them, so among the assumptions of the same chat the one with a question's words is that question
 * (`questionsInFewerWords`; the web app offers what this would keep). The assumptions concern the spec the chat was started on; without one they
 * are the person's own.
 *
 * EAS-2: `askSomebody`: a question of an open card goes to somebody else, in the transaction that answers the card.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, openQuestionKey, unansweredQuestions, type AgentChatQuestion, type KeptQuestions } from '@nexgile/platform-client'
import { questionsInFewerWords } from '@nexgile/spec-model/open-points'
import { ownChat, readMessages } from '../agent-chat/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { SourceReader } from '../requirement-sources.ts'
import type { SpecsChangeActor } from '../store.ts'
import { createPoint, decidePoint, OpenPointExists, requireOpenPoints, rightsOn, updatePoint, type OpenPointsEnv, type PlacedLink } from './service.ts'
import { assumptionsByQuestion, assumptionsOfChat, lockProjectPoints, pointDocuments, readPoint } from './store.ts'

const L = OPEN_POINT_LIMITS
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

const recommendedOf = (q: AgentChatQuestion): string | null => (q.kind === 'choice' ? (q.options.find((o) => o.id === q.recommended)?.label ?? null) : null)

/** The spec a chat was started on, when it is one of the project. */
async function specOfChat(tx: OrgTx, projectId: string, context: { kind: string; documentId?: string } | null): Promise<PlacedLink[]> {
  if (context?.kind !== 'document' || !context.documentId) return []
  const document = (await pointDocuments(tx, [context.documentId])).get(context.documentId)
  return document?.specId && document.projectId === projectId ? [{ specId: document.specId }] : []
}

/** What a question becomes when somebody has to answer it: an assumption with the answer the agent recommended, which the team goes on with. */
const assumptionOf = (q: AgentChatQuestion, note: string) => {
  const title = cut(q.text, L.titleChars)
  const words = [...(title === q.text ? [] : [q.text]), ...(note ? [note] : []), ...(q.why ? [q.why] : [])].join('\n\n')
  return { kind: 'assumption' as const, title, sides: [], assumed: recommendedOf(q), ...(words ? { note: cut(words, L.noteChars) } : {}) }
}

/**
 * EAS-2: a person who does not know asks somebody who does, instead of answering a card: the question waits for them as an assumption, and they
 * are told. One that the project has already goes to them, and is not asked a second time; one that is settled stays as it is. Answers its number.
 */
export async function askSomebody(
  tx: OrgTx,
  env: OpenPointsEnv,
  reader: SourceReader,
  actor: SpecsChangeActor,
  chat: { projectId: string; context: { kind: string; documentId?: string } | null },
  asked: { question: AgentChatQuestion; personId: string; note: string },
): Promise<number> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  const rights = await rightsOn(tx, reader, chat.projectId)
  if (!rights.comment) throw new ApiError('forbidden')
  // as for any open point: who may only comment names one, and does not hand it to somebody else
  if (!rights.edit && asked.personId !== reader.userId) throw new ApiError('forbidden', 'You need to be an editor of the project to ask somebody else.')
  const body = { ...assumptionOf(asked.question, asked.note), ownerId: asked.personId }
  try {
    return (await createPoint(tx, env, reader, actor, rights.project, { body, links: await specOfChat(tx, chat.projectId, chat.context), state: 'open' })).number
  } catch (err) {
    if (!(err instanceof OpenPointExists)) throw err
    const point = (await readPoint(tx, chat.projectId, err.point.number))!
    const seen = { updatedAt: new Date(point.updatedAt).toISOString() }
    if (point.state === 'proposed' && rights.edit) await decidePoint(tx, env, reader, actor, chat.projectId, point.number, { outcome: 'accepted', ownerId: asked.personId, ...seen })
    else if (point.state === 'open' && point.ownerId !== asked.personId && rights.edit) await updatePoint(tx, env, reader, actor, chat.projectId, point.number, { ownerId: asked.personId, ...seen })
    return point.number
  }
}

export async function keepQuestions(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, projectId: string, chatId: string): Promise<KeptQuestions> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  const rights = await rightsOn(tx, reader, projectId)
  if (!rights.comment) throw new ApiError('forbidden')
  const chat = await ownChat(tx, chatId, reader.userId)
  if (chat.projectId !== projectId) throw new ApiError('not_found')
  const questions = unansweredQuestions(await readMessages(tx, chat.id)).slice(0, L.keptQuestions)
  const links = await specOfChat(tx, projectId, chat.context)
  await lockProjectPoints(tx, projectId)
  const there = await assumptionsByQuestion(tx, projectId)
  const isThere = new Set(questions.flatMap((q) => there.get(openQuestionKey(cut(q.text, L.titleChars)))?.number ?? []))
  const reworded = questionsInFewerWords(
    questions.map((q) => q.text).filter((text) => !there.has(openQuestionKey(cut(text, L.titleChars)))),
    (await assumptionsOfChat(tx, projectId, chat.id)).filter((point) => !isThere.has(point.number)),
  )
  const out: KeptQuestions = { created: [], existing: [] }
  for (const q of questions) {
    const title = cut(q.text, L.titleChars)
    const found = there.get(openQuestionKey(title)) ?? reworded.get(q.text)
    if (found && !(found.state === 'proposed' && rights.edit)) {
      if (!out.existing.includes(found.number)) out.existing.push(found.number)
      continue
    }
    if (found) {
      // the agent named it meanwhile: the press is the person's yes
      const point = (await readPoint(tx, projectId, found.number))!
      await decidePoint(tx, env, reader, actor, projectId, found.number, { outcome: 'accepted', updatedAt: new Date(point.updatedAt).toISOString() })
      out.created.push({ number: found.number, title: point.title })
      there.set(openQuestionKey(title), { number: found.number, state: 'open' })
      continue
    }
    const body = assumptionOf(q, '')
    const point = await createPoint(tx, env, reader, actor, rights.project, { body, links, state: 'open' })
    out.created.push({ number: point.number, title: point.title })
    there.set(openQuestionKey(title), { number: point.number, state: point.state })
  }
  return out
}
