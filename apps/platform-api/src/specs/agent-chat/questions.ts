/**
 * GRN-2: the Questions card of an Ask the agent answer.
 *
 * - `questionsCardOf`: the card the Specs tool `ask_questions` stores (mcp/tools/ask-questions.ts) from what the agent
 *   asked: ids `q1` … `q8`, option ids `a` … `f`, every text on one line and trimmed, the recommended option by its id
 *   (GRN-3.1: `preselected` when the agent asked to show it already chosen, the default of a simple question).
 *   A question or option left empty by that, or an option repeated in its question, is a problem the agent is told.
 * - `checkedAnswers`: the person's answers to the card, checked against it (service.ts `sendMessage`): each question
 *   once, an option of the question or text where the question takes it, nothing with a skip. They are stored as given
 *   (trimmed), and `renderAgentChatAnswers` writes them as the person's message.
 */
import type { AgentChatAnswers, AgentChatQuestion, TakenList } from '@nexgile/platform-client'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../http/errors.ts'
import { checkedTaken } from '../taken/lists.ts'

const OPTION_IDS = ['a', 'b', 'c', 'd', 'e', 'f'] as const

/** Control and bidirectional formatting characters, as the chat's other one-line texts drop them. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const oneLine = (s: string): string => s.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()

/** The card, or the first problem in words the agent can act on. */
export function questionsCardOf(input: SpecsMcpToolInput<'ask_questions'>): { card: AgentChatQuestion[] } | { problem: string } {
  const card: AgentChatQuestion[] = []
  for (const [i, q] of (input.questions ?? []).entries()) {
    const id = `q${i + 1}`
    const where = `questions[${i}]`
    const text = oneLine(q.question)
    if (!text) return { problem: `${where}.question is empty.` }
    if (!q.options) {
      card.push({ id, kind: 'text', text })
      continue
    }
    const labels = q.options.map(oneLine)
    const empty = labels.findIndex((l) => !l)
    if (empty >= 0) return { problem: `${where}.options[${empty}] is empty.` }
    const seen = new Set<string>()
    for (const [k, l] of labels.entries()) {
      const key = l.toLocaleLowerCase()
      if (seen.has(key)) return { problem: `${where}.options[${k}] repeats another option of the question ("${l}").` }
      seen.add(key)
    }
    const options = labels.map((label, k) => ({ id: OPTION_IDS[k]!, label }))
    const recommended = q.recommended === undefined ? null : OPTION_IDS[q.recommended]!
    card.push({ id, kind: 'choice', text, options, recommended, other: q.other === true, ...(q.preselect === true && recommended !== null ? { preselected: true as const } : {}) })
  }
  return { card }
}

function invalid(path: string, message: string): ApiError {
  return new ApiError('validation_failed', undefined, { details: [{ path, message }] })
}

const clean = (s: string): string => s.replace(/\r\n?/g, '\n').trim()

/**
 * The person's answers to `card`, as they are stored: trimmed, in the card's order, an empty note left out. Throws 422
 * `validation_failed` (with the path in `body.answers`) for answers the card does not take.
 */
export function checkedAnswers(card: readonly AgentChatQuestion[], given: AgentChatAnswers, lists: readonly TakenList[] | null = null): AgentChatAnswers {
  const note = given.note === undefined ? '' : clean(given.note)
  const withNote = note ? { note } : {}
  if (given.skipped) {
    if (given.answers.length > 0) throw invalid('body.answers.answers', 'must be empty when the questions are skipped')
    if (given.taken && given.taken.struck.length + given.taken.added.length > 0) throw invalid('body.answers.taken', 'must be empty when the questions are skipped')
    return { messageId: given.messageId, skipped: true, answers: [], ...withNote }
  }
  if (!lists && given.taken) throw invalid('body.answers.taken', 'this card has no lists')
  // DPH-8: a card with lists is agreed to as it is, whatever its questions got
  const taken = lists ? { taken: checkedTaken(lists, given.taken) } : {}
  const byId = new Map(card.map((q) => [q.id, q]))
  const seen = new Set<string>()
  const answers: AgentChatAnswers['answers'] = []
  for (const [i, a] of given.answers.entries()) {
    const path = `body.answers.answers.${i}`
    const q = byId.get(a.questionId)
    if (!q) throw invalid(`${path}.questionId`, 'is not a question of this card')
    if (seen.has(q.id)) throw invalid(`${path}.questionId`, 'answers a question twice')
    seen.add(q.id)
    const text = a.text === undefined ? '' : clean(a.text)
    if (q.kind === 'text') {
      if (a.optionId !== undefined) throw invalid(`${path}.optionId`, 'this question has no options')
      if (!text) throw invalid(`${path}.text`, 'must not be empty')
      answers.push({ questionId: q.id, text })
      continue
    }
    if (a.optionId !== undefined) {
      if (a.text !== undefined) throw invalid(`${path}.text`, 'give an option or another answer, not both')
      if (!q.options.some((o) => o.id === a.optionId)) throw invalid(`${path}.optionId`, 'is not an option of this question')
      answers.push({ questionId: q.id, optionId: a.optionId })
      continue
    }
    if (!q.other) throw invalid(`${path}.optionId`, 'choose one of the options: this question takes no other answer')
    if (!text) throw invalid(`${path}.text`, 'must not be empty')
    answers.push({ questionId: q.id, text })
  }
  if (answers.length === 0 && !note && !lists) throw invalid('body.answers.answers', 'answer at least one question, write a note, or skip the questions')
  const order = new Map(card.map((q, i) => [q.id, i]))
  answers.sort((x, y) => order.get(x.questionId)! - order.get(y.questionId)!)
  return { messageId: given.messageId, skipped: false, answers, ...withNote, ...taken }
}
