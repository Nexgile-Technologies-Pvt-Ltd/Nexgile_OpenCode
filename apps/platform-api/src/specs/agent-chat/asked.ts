/**
 * What an answer asked of its person, as words: the Questions card (GRN-2), and before it the lists of what was taken from
 * pictures and notes (DPH-8). And what the person sent for them.
 */
import type { AgentChatAnswer, AgentChatAnswers, AgentChatQuestions } from '@nexgile/platform-client'
import { renderAgentChatAnswers, renderAgentChatQuestions } from '@nexgile/shared/specs/agent-chat-prompt'
import { AGENT_CHAT_TAKEN_SKIPPED, renderAgentChatTaken, renderAgentChatTakenAnswer, takenLineWords, takenListName } from '@nexgile/shared/specs/taken-prompt'
import type { StoredList } from '../taken/lists.ts'

interface Asking {
  questions: AgentChatQuestions | null
  taken: StoredList[] | null
}

/** Whether the answer waits for its person: they have a card to look at. */
export const asksPerson = (m: Asking): boolean => m.questions !== null || m.taken !== null

/** The lines that the person struck on the card of the answer `id`, wherever in the chat they did. */
export const struckOf = (id: string, messages: ReadonlyArray<{ answers: AgentChatAnswers | null }>): ReadonlySet<string> =>
  new Set(messages.flatMap((m) => (m.answers?.messageId === id ? (m.answers.taken?.struck ?? []) : [])))

/** An answer's text with its card after it, so that a new session knows what it asked. A line that was struck is not named again. */
export function askedText(m: Asking & { id: string; text: string }, messages: ReadonlyArray<{ answers: AgentChatAnswers | null }>): string {
  if (!asksPerson(m)) return m.text
  return [m.text.trim(), m.taken ? renderAgentChatTaken(m.taken, [...struckOf(m.id, messages)]) : '', m.questions ? renderAgentChatQuestions(m.questions) : ''].filter(Boolean).join('\n\n')
}

/** The lists for whoever reads the chat outside of it, in Markdown: its export and its copy for others. */
export function takenMarkdown(lists: readonly StoredList[], struck: ReadonlySet<string>): string {
  const parts = lists.map((list) => [`What was taken from ${takenListName(list)}:`, '', ...list.lines.map((l) => `- ${markdownText(takenLineWords(l))}${struck.has(l.id) ? ' (left out)' : ''}`)].join('\n'))
  return parts.join('\n\n')
}
const markdownText = (text: string) => text.replace(/[\\`*_[\]<>]/g, '\\$&')

/** What the person sent for a card, as their message. `before`: what they had answered, when they change an answer (EAS-2). */
export function answersText(card: Asking, answers: AgentChatAnswers, before?: ReadonlyMap<string, AgentChatAnswer>): string {
  const questions = card.questions ?? []
  if (!card.taken || answers.changed) return renderAgentChatAnswers(questions, answers, before)
  if (answers.skipped) return [AGENT_CHAT_TAKEN_SKIPPED, answers.note].filter(Boolean).join('\n\n')
  const lists = renderAgentChatTakenAnswer(card.taken, answers.taken ?? { struck: [], added: [] })
  // without an answer and without a note there is nothing to say of the questions but that they are open
  const rest = questions.length > 0 ? renderAgentChatAnswers(questions, answers) : (answers.note ?? '')
  return [lists, rest].filter(Boolean).join('\n\n')
}
