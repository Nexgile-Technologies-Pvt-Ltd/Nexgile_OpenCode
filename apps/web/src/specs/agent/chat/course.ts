/**
 * EAS-2, without React: an agent's questions one after the other (docs/specs/getting-started.md, "One question at a time"). What the person chose
 * and typed on a card, the answers that go to the server, where in the course a question stands, and what is decided already.
 *
 * The answer that the agent recommends is chosen until the person chooses another one, so Enter takes it. Words in the field go before it. A card
 * with several questions shows them one by one and is sent once, after the last one: only then does the agent read.
 */
import { AGENT_CHAT_LIMITS, answersByCard, courseOf, type AgentChatAnswer, type AgentChatMessage, type AgentChatQuestion } from '@nexgile/platform-client'
import { KEPT_ANSWERS_PREFIX } from '../../../security/clear-browser-data'
import { sessionStore } from '../../../shell/session'
import { steadyStorage, type WordStorage } from '../../../shell/steady-storage'
import { answeredLine, type AnsweredLine, type CardAnswers } from './questions'

export const OWN = 'own'

/** What a person did with one question of a card. */
export interface CoursePick {
  /** The id of an answer, or {@link OWN}; absent until they chose one. */
  choice?: string
  /** Their own words. */
  text: string
  /** What they said in place of an answer. */
  instead?: Pick<AgentChatAnswer, 'as' | 'personId' | 'text'>
  /** They went on from it: it holds what is chosen, or `instead`. */
  done?: true
}

export interface CourseDraft {
  /** The question that is on the screen. */
  at: number
  picks: Readonly<Record<string, CoursePick>>
}

export const NO_PICK: CoursePick = { text: '' }
export const NO_DRAFT: CourseDraft = { at: 0, picks: {} }

const hasSides = (q: AgentChatQuestion): boolean => q.kind === 'choice' && q.options.some((o) => o.pro !== undefined || o.con !== undefined)

/** A question about the product. One that is only about going on ("Shall I write the next one?") says neither what it is about nor why it is asked. */
export const isDecision = (q: AgentChatQuestion): boolean => q.topic !== undefined || q.why !== undefined || hasSides(q)

/** Several at once, or one about the product: with "I do not know" and the other ways. */
export const hasWays = (questions: readonly AgentChatQuestion[]): boolean => questions.length > 1 || questions.some(isDecision)

/** What is chosen: an answer's id, {@link OWN}, or null. */
export function chosenOf(q: AgentChatQuestion, pick: CoursePick = NO_PICK): string | null {
  const own = pick.text.trim() === '' ? null : OWN
  if (q.kind === 'text') return own
  if (pick.choice === OWN || pick.choice === undefined) return own ?? q.recommended
  return q.options.some((o) => o.id === pick.choice) ? pick.choice : q.recommended
}

export const isTooLong = (pick: CoursePick = NO_PICK): boolean => [...pick.text.trim()].length > AGENT_CHAT_LIMITS.answerChars

/** The answer that **Take it** gives; null while there is none. */
export function answerOfPick(q: AgentChatQuestion, pick: CoursePick = NO_PICK): AgentChatAnswer | null {
  if (pick.instead) return { questionId: q.id, ...pick.instead }
  const chosen = chosenOf(q, pick)
  if (chosen === null) return null
  return chosen === OWN ? { questionId: q.id, text: pick.text.trim() } : { questionId: q.id, optionId: chosen }
}

const isTouched = (pick: CoursePick): boolean => pick.done === true || pick.choice !== undefined || pick.text.trim() !== ''

/**
 * What goes to the server after the last question: what the person went on from. With **Enough, write now** also what they chose or typed on the
 * question that is on the screen, and nothing that only stood there chosen.
 */
export function courseAnswers(messageId: string, questions: readonly AgentChatQuestion[], draft: CourseDraft, enough = false): CardAnswers {
  const answers = questions.flatMap((q) => {
    const pick = draft.picks[q.id]
    return pick && (enough ? isTouched(pick) : pick.done) ? (answerOfPick(q, pick) ?? []) : []
  })
  if (answers.length === 0 && !enough) return { messageId, skipped: true }
  return { messageId, answers, ...(enough ? { enough: true as const } : {}) }
}

/**
 * The own words of a card that was closed before they were sent: the person answered in another tab, or went on with a message. Not those they
 * went past with **Skip** or **Decide for me**, and none that are among the answers.
 */
export const unsentWords = (questions: readonly AgentChatQuestion[], draft: CourseDraft, sent: readonly AgentChatAnswer[]): string[] =>
  questions.flatMap((q) => {
    const pick = draft.picks[q.id]
    const words = pick && !pick.instead && chosenOf(q, pick) === OWN ? pick.text.trim() : ''
    return words === '' || sent.some((a) => a.questionId === q.id && a.text === words) ? [] : [words]
  })

/** The pick that stands for an answer, to change it. */
export function pickOfAnswer(answer: AgentChatAnswer | null): CoursePick {
  if (!answer || answer.as) return NO_PICK
  return answer.optionId ? { choice: answer.optionId, text: '' } : { choice: OWN, text: answer.text ?? '' }
}

/** Whether two answers say the same. */
export const isSameAnswer = (a: AgentChatAnswer | null, b: AgentChatAnswer | null): boolean =>
  a !== null && b !== null && a.optionId === b.optionId && a.text === b.text && a.as === b.as && a.personId === b.personId

type CourseMessages = readonly AgentChatMessage[]

/** Where a question stands: "question 3, about 4 more". `more` is null when the agent does not say how many it still has. */
export function standOf(messages: CourseMessages, card: Pick<AgentChatMessage, 'id' | 'questions'>, at: number): { n: number; more: number | null } {
  const course = courseOf(messages)
  const here = course.findIndex((m) => m.id === card.id)
  const before = course.slice(0, Math.max(here, 0)).reduce((sum, m) => sum + (m.questions?.length ?? 0), 0)
  const questions = card.questions ?? []
  const after = questions.length - at - 1
  const more = questions[at]?.more
  return { n: before + at + 1, more: more === undefined && after === 0 ? null : after + (more ?? 0) }
}

/** What the person sent instead of answers to a card: a message of their own, or another answer to an earlier question. */
export function wentOnWith(messages: CourseMessages, card: Pick<AgentChatMessage, 'id' | 'status'>): 'message' | 'change' | undefined {
  const next = messages[messages.findIndex((m) => m.id === card.id) + 1]
  return next?.role !== 'person' || card.status !== 'done' ? undefined : next.answers?.changed ? 'change' : 'message'
}

/** One question that somebody dealt with, and what holds of it now. */
export interface Decision {
  /** The card's message. */
  messageId: string
  question: AgentChatQuestion
  answer: AgentChatAnswer | null
  line: AnsweredLine
}

/** What was said about the product in this chat, the first question first. */
export function decisionsOf(messages: CourseMessages): Decision[] {
  const now = answersByCard(messages)
  return messages.flatMap((m) => {
    const given = now.get(m.id)
    if (!m.questions || !given || !hasWays(m.questions)) return []
    return m.questions.map((question) => {
      const answer = given.answers.get(question.id) ?? null
      return { messageId: m.id, question, answer, line: answeredLine(question, { skipped: false, answers: answer ? [answer] : [] }) }
    })
  })
}

// ── What is not sent yet is there again after a reload, and tomorrow ──

const KEPT_CARDS = 20
const KEPT_MS = 30 * 24 * 60 * 60 * 1000

interface KeptDraft {
  at: number
  /** Whose agent asked: with it the draft goes when the person leaves the organisation (`security/left-organisation.ts`). */
  orgId?: string
  draft: CourseDraft
}

const personHere = () => sessionStore.snapshot().session?.user.id

function readAll(storage: WordStorage, key: string): Record<string, KeptDraft> {
  try {
    const kept: unknown = JSON.parse(storage.getItem(key) ?? '{}')
    return kept !== null && typeof kept === 'object' && !Array.isArray(kept) ? (kept as Record<string, KeptDraft>) : {}
  } catch {
    return {}
  }
}

const isPick = (p: unknown): p is CoursePick => p !== null && typeof p === 'object' && typeof (p as CoursePick).text === 'string'

/** What the person did not send of this card; {@link NO_DRAFT} for nothing. */
export function keptDraft(messageId: string, questions: readonly AgentChatQuestion[], userId = personHere(), storage = steadyStorage('local')): CourseDraft {
  const draft = userId ? readAll(storage, KEPT_ANSWERS_PREFIX + userId)[messageId]?.draft : undefined
  if (!draft || !Number.isInteger(draft.at) || draft.at < 0 || draft.at >= questions.length || draft.picks === null || typeof draft.picks !== 'object') return NO_DRAFT
  return Object.values(draft.picks).every(isPick) ? draft : NO_DRAFT
}

/** Keeps it in this browser, for this person; null forgets it. */
export function keepDraft(messageId: string, draft: CourseDraft | null, now = Date.now(), userId = personHere(), storage = steadyStorage('local')): void {
  if (!userId) return
  const key = KEPT_ANSWERS_PREFIX + userId
  const { [messageId]: _before, ...others } = readAll(storage, key)
  const rest = Object.entries(others)
    .filter(([, one]) => typeof one?.at === 'number' && now - one.at < KEPT_MS)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, KEPT_CARDS - 1)
  const orgId = sessionStore.snapshot().session?.currentOrgId
  const all = draft ? [[messageId, { at: now, ...(orgId && { orgId }), draft }] as const, ...rest] : rest
  if (all.length === 0) storage.removeItem(key)
  else storage.setItem(key, JSON.stringify(Object.fromEntries(all)))
}
