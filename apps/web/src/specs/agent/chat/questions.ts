/**
 * GRN-2's Questions card without React: where a card stands in its chat (open, answered, or closed by a later
 * message), what the person picked and typed in it, the answers that go to the server, and the lines of the read-only
 * card. The server checks the answers again (`checkedAnswers`, platform-api's questions.ts): this only keeps the
 * buttons honest.
 */
import { AGENT_CHAT_LIMITS, answersByCard, type AgentChatAnswer, type AgentChatAnswers, type AgentChatMessage, type AgentChatQuestion } from '@nexgile/platform-client'

/** The answers the person sends: the server's body without its defaults. */
export type CardAnswers = Pick<AgentChatAnswers, 'messageId'> & Partial<Pick<AgentChatAnswers, 'skipped' | 'answers' | 'note' | 'taken' | 'enough' | 'changed'>>

/**
 * Where a card stands: `open` (the chat's last message, done: it takes answers), `answered` (the next message is the
 * person's answers or skip; EAS-2: with the answers that hold now, `changed` when they are others than those of then), or `closed` (a later
 * message came without them, or the answer did not end done).
 */
export type CardStanding = { kind: 'open' } | { kind: 'answered'; answers: AgentChatAnswers; changed?: true } | { kind: 'closed' }

/** What the card needs to know of a message. The chat with Studio's assistant has cards too, in messages of its own. */
export type CardMessage = { id: string; role: string; status: string; answers?: AgentChatAnswers | null | undefined }

export function cardStanding(messages: readonly CardMessage[], card: Pick<CardMessage, 'id' | 'status'>): CardStanding {
  const at = messages.findIndex((m) => m.id === card.id)
  // a card that is not in the chat read (another chat open meanwhile) takes nothing
  if (at === -1) return { kind: 'closed' }
  const next = messages[at + 1]
  if (next?.role === 'person' && next.answers?.messageId === card.id) {
    if (!messages.some((m) => m.answers?.changed && m.answers.messageId === card.id)) return { kind: 'answered', answers: next.answers }
    const now = answersByCard(messages).get(card.id)!
    return { kind: 'answered', answers: { ...next.answers, skipped: now.skipped, answers: [...now.answers.values()] }, changed: true }
  }
  if (!next && card.status === 'done') return { kind: 'open' }
  return { kind: 'closed' }
}

/** What the person did with one question: an option, the box for another answer, or the words of a free-text one. */
export interface QuestionPick {
  /** The option chosen, or `other` for the box (a choice question that offers one). */
  choice: string | null
  /** The box's words (another answer, or a free-text question's answer). */
  text: string
}

export interface CardDraft {
  picks: Readonly<Record<string, QuestionPick>>
  note: string
}

export const emptyDraft = (): CardDraft => ({ picks: {}, note: '' })

/** GRN-3.1: a choice question whose recommended option the card shows already chosen (the default of a simple question). */
export const isPreselected = (question: AgentChatQuestion): boolean => question.kind === 'choice' && question.preselected === true && question.options.some((o) => o.id === question.recommended)

/** The draft a card opens with: each preselected question's default chosen, nothing else. */
export function initialDraft(questions: readonly AgentChatQuestion[]): CardDraft {
  const picks: Record<string, QuestionPick> = {}
  for (const q of questions) if (q.kind === 'choice' && isPreselected(q)) picks[q.id] = { choice: q.recommended, text: '' }
  return { picks, note: '' }
}

export const OTHER = 'other'

export const pickOf = (draft: CardDraft, questionId: string): QuestionPick => draft.picks[questionId] ?? { choice: null, text: '' }

const chars = (s: string): number => [...s].length

/** The answer a pick gives, or null (not answered). */
function answerOf(question: AgentChatQuestion, pick: QuestionPick): AgentChatAnswer | null {
  const text = pick.text.trim()
  if (question.kind === 'text') return text ? { questionId: question.id, text } : null
  if (pick.choice === OTHER) return question.other && text ? { questionId: question.id, text } : null
  if (pick.choice && question.options.some((o) => o.id === pick.choice)) return { questionId: question.id, optionId: pick.choice }
  return null
}

/** The draft's problems: boxes past their limits, and whether there is anything to send. */
export interface DraftCheck {
  /** Questions whose box is past `answerChars`. */
  tooLong: ReadonlySet<string>
  noteTooLong: boolean
  /** How many questions the draft answers. */
  answered: number
  /** Submit may be pressed: something answered or a note, and nothing too long. */
  canSubmit: boolean
  /** Skip all may be pressed: the note (sent with the skip) is not too long. */
  canSkip: boolean
}

export function checkDraft(questions: readonly AgentChatQuestion[], draft: CardDraft): DraftCheck {
  const tooLong = new Set<string>()
  let answered = 0
  for (const q of questions) {
    const pick = pickOf(draft, q.id)
    // a box that is not sent (another option chosen) does not count
    const boxSent = q.kind === 'text' || pick.choice === OTHER
    if (boxSent && chars(pick.text.trim()) > AGENT_CHAT_LIMITS.answerChars) tooLong.add(q.id)
    if (answerOf(q, pick)) answered++
  }
  const noteTooLong = chars(draft.note.trim()) > AGENT_CHAT_LIMITS.noteChars
  const some = answered > 0 || draft.note.trim().length > 0
  return { tooLong, noteTooLong, answered, canSubmit: some && tooLong.size === 0 && !noteTooLong, canSkip: !noteTooLong }
}

/** The body of **Submit**: the answers in the card's order, and the note when there is one. */
export function submittedAnswers(card: Pick<AgentChatMessage, 'id'> & { questions: readonly AgentChatQuestion[] }, draft: CardDraft): CardAnswers {
  const answers = card.questions.map((q) => answerOf(q, pickOf(draft, q.id))).filter((a): a is AgentChatAnswer => a !== null)
  const note = draft.note.trim()
  return { messageId: card.id, answers, ...(note ? { note } : {}) }
}

/** The body of **Skip all**, with the note when there is one. */
export function skippedAnswers(card: Pick<AgentChatMessage, 'id'>, draft: CardDraft): CardAnswers {
  const note = draft.note.trim()
  return { messageId: card.id, skipped: true, ...(note ? { note } : {}) }
}

/**
 * One question of the read-only card: the option chosen (and whether the agent recommended it, or it was the default the
 * card showed chosen), another answer, words, or nothing.
 */
export type AnsweredLine =
  | { kind: 'option'; label: string; recommended: boolean; preselected: boolean }
  | { kind: 'other'; text: string }
  | { kind: 'text'; text: string }
  /** EAS-2: said in place of an answer. `label` is what the agent recommended, which it goes on with; `point` the open point that waits for the person who was asked. */
  | { kind: 'unknown' }
  | { kind: 'decide'; label: string | null }
  | { kind: 'ask'; point: number | null }
  | { kind: 'none' }

export function answeredLine(question: AgentChatQuestion, answers: Pick<AgentChatAnswers, 'answers' | 'skipped'>): AnsweredLine {
  if (answers.skipped) return { kind: 'none' }
  const a = answers.answers.find((x) => x.questionId === question.id)
  if (!a) return { kind: 'none' }
  if (a.as === 'unknown') return { kind: 'unknown' }
  if (a.as === 'ask') return { kind: 'ask', point: a.point ?? null }
  if (a.as === 'decide') return { kind: 'decide', label: question.kind === 'choice' ? (question.options.find((o) => o.id === question.recommended)?.label ?? null) : null }
  if (question.kind === 'text') return a.text ? { kind: 'text', text: a.text } : { kind: 'none' }
  if (a.optionId) {
    const option = question.options.find((o) => o.id === a.optionId)
    return option ? { kind: 'option', label: option.label, recommended: question.recommended === option.id, preselected: question.recommended === option.id && isPreselected(question) } : { kind: 'none' }
  }
  return a.text ? { kind: 'other', text: a.text } : { kind: 'none' }
}
