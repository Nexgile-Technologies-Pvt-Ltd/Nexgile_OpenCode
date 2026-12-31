/**
 * GRN-2: the Questions card of an Ask the agent answer.
 *
 * - `questionsCardOf`: the card the Specs tool `ask_questions` stores (mcp/tools/ask-questions.ts) from what the agent
 *   asked: ids `q1` … `q8`, option ids `a` … `f`, every text on one line and trimmed, the recommended option by its id
 *   (GRN-3.1: `preselected` when the agent asked to show it already chosen, the default of a simple question).
 *   A question or option left empty by that, or an option repeated in its question, is a problem the agent is told.
 *   EAS-2: with `oneByOne` (Specs in full depth) what a question is about, why it is asked, and what speaks for and against each
 *   answer are kept, and every question takes an answer in the person's own words. Without it they are left out, so that a
 *   card is the one from before.
 * - `checkedAnswers`: the person's answers to the card, checked against it (service.ts `sendMessage`): each question
 *   once, an option of the question or text where the question takes it, nothing with a skip. They are stored as given
 *   (trimmed), and `renderAgentChatAnswers` writes them as the person's message. EAS-2: only with `ways` can a person say
 *   something in place of an answer (`as`), that it was enough, or change an answer.
 * - `askedInARow` (EAS-2): how long the course of questions is that the chat is in.
 */
import type { OrgTx } from '@nexgile/db'
import { courseOf, type AgentChatAnswers, type AgentChatQuestion, type CourseMessage, type TakenList } from '@nexgile/platform-client'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../http/errors.ts'
import { checkedTaken } from '../taken/lists.ts'
import { turnChanges } from './changes.ts'

const OPTION_IDS = ['a', 'b', 'c', 'd', 'e', 'f'] as const

/** Control and bidirectional formatting characters, as the chat's other one-line texts drop them. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const oneLine = (s: string): string => s.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()

/** A text of an agent beside a question, on one line; nothing for none. */
const beside = <K extends string>(key: K, text: string | undefined): Partial<Record<K, string>> => {
  const line = oneLine(text ?? '')
  return line ? ({ [key]: line } as Record<K, string>) : {}
}

/** The end of a sentence that asks, in the scripts that have a sign of their own for it. */
const ASKS = /[?？؟]["'”’»」』)]*$/u

/** The card, or the first problem in words the agent can act on. */
export function questionsCardOf(input: SpecsMcpToolInput<'ask_questions'>, { oneByOne = false }: { oneByOne?: boolean } = {}): { card: AgentChatQuestion[] } | { problem: string } {
  const card: AgentChatQuestion[] = []
  for (const [i, q] of (input.questions ?? []).entries()) {
    const id = `q${i + 1}`
    const where = `questions[${i}]`
    const text = oneLine(q.question)
    if (!text) return { problem: `${where}.question is empty.` }
    const around = oneByOne ? { ...beside('topic', q.topic), ...beside('why', q.why), ...(input.more === undefined ? {} : { more: input.more }) } : {}
    if (!q.options) {
      card.push({ id, kind: 'text', text, ...around })
      continue
    }
    const given = q.options.map((o) => (typeof o === 'string' ? { answer: o } : o))
    const labels = given.map((o) => oneLine(o.answer))
    const empty = labels.findIndex((l) => !l)
    if (empty >= 0) return { problem: `${where}.options[${empty}] is empty.` }
    // A person picks an answer: an option that asks back ("Should this be left out?") leaves them with a second question.
    const asks = oneByOne ? labels.findIndex((l) => ASKS.test(l)) : -1
    if (asks >= 0) return { problem: `${where}.options[${asks}] is a question ("${labels[asks]}"). An option is an answer that the person can give: write the answer.` }
    const seen = new Set<string>()
    for (const [k, l] of labels.entries()) {
      const key = l.toLocaleLowerCase()
      if (seen.has(key)) return { problem: `${where}.options[${k}] repeats another option of the question ("${l}").` }
      seen.add(key)
    }
    // The card is there to decide with: a decision (it has a topic; one about going on has none) shows both sides of its answers.
    if (oneByOne && !input.taken?.length && q.preselect !== true && oneLine(q.topic ?? '') && !given.some((o) => oneLine(o.for ?? '') || oneLine(o.against ?? ''))) {
      return { problem: `${where}.options say nothing of what speaks for and against them, and the person decides by it. Write each option as {"answer", "for", "against", "from"}; leave topic out where the question is only about how to go on.` }
    }
    const options = labels.map((label, k) => ({ id: OPTION_IDS[k]!, label, ...(oneByOne ? { ...beside('pro', given[k]!.for), ...beside('con', given[k]!.against), ...beside('from', given[k]!.from) } : {}) }))
    const recommended = q.recommended === undefined ? null : OPTION_IDS[q.recommended]!
    card.push({ id, kind: 'choice', text, ...around, options, recommended, other: oneByOne || q.other === true, ...(q.preselect === true && recommended !== null ? { preselected: true as const } : {}) })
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
export function checkedAnswers(card: readonly AgentChatQuestion[], given: AgentChatAnswers, { ways = false, lists: shown = null }: { ways?: boolean; lists?: readonly TakenList[] | null } = {}): AgentChatAnswers {
  // EAS-2: whoever changes an answer afterwards says nothing of the lines that they saw with it
  const lists = given.changed ? null : shown
  const note = given.note === undefined ? '' : clean(given.note)
  const withNote = { ...(given.enough ? { enough: true as const } : {}), ...(given.changed ? { changed: true as const } : {}), ...(note ? { note } : {}) }
  if (!ways && (given.enough || given.changed)) throw invalid(`body.answers.${given.enough ? 'enough' : 'changed'}`, 'is not offered for this card')
  if (given.changed && (given.skipped || given.enough)) throw invalid('body.answers.changed', 'changes answers: it goes with nothing else')
  if (given.skipped && given.enough) throw invalid('body.answers.enough', 'skip the questions, or say that it is enough')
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
    if (a.as !== undefined) {
      if (!ways) throw invalid(`${path}.as`, 'is not offered for this question')
      if (a.optionId !== undefined) throw invalid(`${path}.optionId`, 'give an answer, or say why there is none')
      if (a.as !== 'ask' && a.text !== undefined) throw invalid(`${path}.text`, 'is for the person who is asked')
      if ((a.as === 'ask') !== (a.personId !== undefined)) throw invalid(`${path}.personId`, a.as === 'ask' ? 'must name the person who is asked' : 'is for the person who is asked')
      answers.push({ questionId: q.id, as: a.as, ...(a.personId ? { personId: a.personId } : {}), ...(text ? { text } : {}) })
      continue
    }
    if (a.personId !== undefined) throw invalid(`${path}.personId`, 'is for the person who is asked')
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
  if (answers.length === 0 && given.changed) throw invalid('body.answers.answers', 'must hold the answer that is changed')
  if (answers.length === 0 && !note && !given.enough && !lists) throw invalid('body.answers.answers', 'answer at least one question, write a note, or skip the questions')
  const order = new Map(card.map((q, i) => [q.id, i]))
  answers.sort((x, y) => order.get(x.questionId)! - order.get(y.questionId)!)
  return { messageId: given.messageId, skipped: false, answers, ...withNote, ...taken }
}

/** GRN-7: whether the answers to the card of a Plan first answer say which plan to carry out: an answer, a note, or "Decide for me". */
export const picksPlan = ({ skipped, changed, enough, answers }: AgentChatAnswers): boolean =>
  !skipped && !changed && (answers.length === 0 ? !enough : answers.some((a) => a.as === undefined || a.as === 'decide'))

/** EAS-2: how many cards the agent asked one after the other, up to `messages`' last one: the answer that is being written left out. */
export async function askedInARow(tx: OrgTx, chatId: string, messages: readonly CourseMessage[]): Promise<number> {
  if (!messages.some((m) => m.questions)) return 0
  const changes = await turnChanges(tx, chatId)
  return courseOf(messages.map((m) => ({ ...m, changes: changes.get(m.id) }))).length
}

/** Whether the answer that is being written proposed or changed something already. */
export const hasWrittenSoFar = async (tx: OrgTx, answer: { id: string; chatId: string; proposals: readonly unknown[] }): Promise<boolean> =>
  answer.proposals.length > 0 || ((await turnChanges(tx, answer.chatId, [answer.id])).get(answer.id)?.length ?? 0) > 0
