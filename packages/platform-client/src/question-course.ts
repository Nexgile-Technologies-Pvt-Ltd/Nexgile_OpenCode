/**
 * EAS-2: a course of questions: one card after the other, each question from the last answer (docs/specs/getting-started.md, "One question at
 * a time"). The page shows with it where a person is ("question 3, about 4 more") and what is decided already; the platform ends a course that
 * goes on for too long.
 *
 * - {@link courseOf}: the cards of the course that a chat is in.
 * - {@link answersByCard}: what holds of each card now, with the answers that a person changed later.
 */
import type { AgentChatAnswer, AgentChatAnswers, AgentChatQuestion } from './schemas/specs-agent-questions.ts'

/** Cards that an agent asks one after the other before it writes; the next one is refused. */
export const QUESTIONS_IN_A_ROW = 10

/** What a course needs to know of a message. */
export interface CourseMessage {
  id: string
  role: string
  status: string
  questions?: readonly AgentChatQuestion[] | null | undefined
  answers?: AgentChatAnswers | null | undefined
  /** What an answer proposed, and which documents it changed. */
  proposals?: readonly unknown[] | undefined
  changes?: readonly unknown[] | undefined
  /** The skill or the button that a question chose. */
  skills?: readonly unknown[] | undefined
  task?: unknown
}

const hasWritten = (m: CourseMessage): boolean => (m.proposals?.length ?? 0) > 0 || (m.changes?.length ?? 0) > 0

/**
 * The answers with a card of the course that the chat is in, the first card first; `messages` in their order. A course begins after an answer
 * that wrote something (which may end with the first card of the next course), where the person chose a skill or pressed a button, and after
 * "Enough, write now". One answer without a card stands in it: the agent answered what the person asked back.
 */
export function courseOf<M extends CourseMessage>(messages: readonly M[]): M[] {
  const cards: M[] = []
  let without = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (m.role === 'person') {
      if (m.answers?.enough) break
      if (!m.answers && ((m.skills?.length ?? 0) > 0 || (m.task ?? null) !== null)) break
      continue
    }
    // an answer that was stopped or failed asked nothing
    if (m.status !== 'done') continue
    if (m.questions?.length) {
      cards.unshift(m)
      without = 0
    } else if (++without > 1) break
    if (hasWritten(m)) break
  }
  return cards
}

/** The answers to a card as they hold now. */
export interface CardAnswersNow {
  skipped: boolean
  /** By the id of the question. */
  answers: ReadonlyMap<string, AgentChatAnswer>
}

/** What holds of each card that was answered, by the id of its message: a later answer to the same question takes the place of the one before it. */
export function answersByCard(messages: ReadonlyArray<Pick<CourseMessage, 'answers'>>): Map<string, CardAnswersNow> {
  const out = new Map<string, { skipped: boolean; answers: Map<string, AgentChatAnswer> }>()
  for (const { answers: given } of messages) {
    if (!given) continue
    const before = given.changed ? out.get(given.messageId) : undefined
    const answers = new Map(before?.answers)
    for (const a of given.answers) answers.set(a.questionId, a)
    out.set(given.messageId, { skipped: given.skipped, answers })
  }
  return out
}

/** Whether somebody answered: chose, wrote, or asked a person. "I do not know" and "Decide for me" leave the question open. */
export const isAnswered = (answer: AgentChatAnswer | undefined): boolean => answer !== undefined && answer.as !== 'unknown' && answer.as !== 'decide'
