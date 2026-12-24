/**
 * REG-4: the questions of a chat with the agent (GRN-2's cards) that nobody answered, kept as assumptions with one press:
 * each question is a title, and the answer the agent recommended is what the team goes on with, because that is what
 * the agent works with once a card is skipped.
 *
 * Only the chat's own person sees it, so only they keep its questions. A question that an assumption of the project asks
 * already is not kept twice; one that the agent proposed meanwhile is accepted. The agent shortens the questions of its
 * cards when it proposes them ("Is that intended?" says little as a title), so among the assumptions of the same chat the
 * one with a question's words is that question. The assumptions concern the spec the chat was started on; without one they
 * are the person's own.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, openQuestionKey, unansweredQuestions, type AgentChatQuestion, type KeptQuestions } from '@nexgile/platform-client'
import { ownChat, readMessages } from '../agent-chat/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { SourceReader } from '../requirement-sources.ts'
import type { SpecsChangeActor } from '../store.ts'
import { createPoint, decidePoint, requireOpenPoints, rightsOn, type OpenPointsEnv, type PlacedLink } from './service.ts'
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

/** How much of a title's words a question must have, and how many of them at the least. */
const SAME_QUESTION = { share: 0.7, words: 3 } as const

/** The words of a text that say something: without "a", "of" and "in", but with the short words of scripts whose words are short. */
const wordsOf = (text: string): Set<string> =>
  new Set(
    [...new Intl.Segmenter('en', { granularity: 'word' }).segment(text.normalize('NFKC').toLowerCase())]
      .filter((part) => part.isWordLike && (part.segment.length > 2 || /\P{Script=Latin}/u.test(part.segment)))
      .map((part) => part.segment),
  )

/** "insert" and "inserts" are one word here. */
const sameWord = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a)))

/** Which of these questions asks what a title asks in fewer words: each question and each title at most once, the likest first. */
function byWords<T extends { title: string }>(questions: readonly string[], points: readonly T[]): Map<string, T> {
  const asked = questions.map((question) => ({ question, words: [...wordsOf(question)] }))
  const pairs = points.flatMap((point) => {
    const words = [...wordsOf(point.title)]
    return asked.flatMap(({ question, words: there }) => {
      const same = words.filter((word) => there.some((other) => sameWord(word, other))).length
      return same >= SAME_QUESTION.words && same / words.length >= SAME_QUESTION.share ? [{ question, point, share: same / words.length }] : []
    })
  })
  const out = new Map<string, T>()
  const taken = new Set<T>()
  for (const { question, point } of pairs.toSorted((a, b) => b.share - a.share)) {
    if (out.has(question) || taken.has(point)) continue
    out.set(question, point)
    taken.add(point)
  }
  return out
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
  const reworded = byWords(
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
    const body = { kind: 'assumption' as const, title, sides: [], assumed: recommendedOf(q), ...(title === q.text ? {} : { note: cut(q.text, L.noteChars) }) }
    const point = await createPoint(tx, env, reader, actor, rights.project, { body, links, state: 'open' })
    out.created.push({ number: point.number, title: point.title })
    there.set(openQuestionKey(title), { number: point.number, state: point.state })
  }
  return out
}
