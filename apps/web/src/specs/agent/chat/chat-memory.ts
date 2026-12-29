/**
 * LIV-6 without React: what the page says of how much a chat's agent still knows, and the summary with which a chat begins that
 * goes on from another one.
 *
 * The numbers come from the platform (`specs.agentChats.memory`), which works them out as it makes the prompt of the next answer.
 * Nothing here counts the messages again: a page that did would sooner or later say something else than the agent gets.
 */
import { AGENT_CHAT_LIMITS, type AgentChatCitation, type AgentChatMemory, type AgentChatMessage } from '@nexgile/platform-client'
import { formatNumber, formatPercent } from '../../../format'
import { citationLabel } from './answer'

type Words = (key: string, values?: Record<string, unknown>) => string

/** How many messages the chat holds before it takes no question any more. */
const MESSAGES_MAX = AGENT_CHAT_LIMITS.messagesPerChat

const isNearlyFullOfMessages = (count: number) => count * 100 >= MESSAGES_MAX * AGENT_CHAT_LIMITS.goOnPercent

/** The chat takes no further question: there is no room for it and its answer. */
export const isChatFull = (messages: readonly AgentChatMessage[]): boolean => messages.length + 2 > MESSAGES_MAX

/** The ring is orange: the agent's memory of the chat, or the chat itself, is nearly full. */
export const isNearlyFull = (memory: Pick<AgentChatMemory, 'usedPercent'>, messageCount: number): boolean => memory.usedPercent >= AGENT_CHAT_LIMITS.goOnPercent || isNearlyFullOfMessages(messageCount)

/** "The agent still knows 60% of this chat." */
export function memoryWords(memory: Pick<AgentChatMemory, 'knownPercent'>, t: Words, locale: string): string {
  return memory.knownPercent === 100 ? t('specs.agent.chat.memory.knowsAll') : t('specs.agent.chat.memory.knowsPart', { percent: formatPercent(memory.knownPercent, { locale }) })
}

/** "This chat has 164 of the 200 messages it can hold." */
export function messagesWords(count: number, t: Words, locale: string): string {
  return t('specs.agent.chat.memory.messages', { count, max: formatNumber(MESSAGES_MAX, { locale }) })
}

/** The lines under those words: what is used, or where the agent's part begins, and how many messages there is still room for. */
export function memoryDetails(memory: Pick<AgentChatMemory, 'usedPercent' | 'knownPercent'>, messageCount: number, t: Words, locale: string): string[] {
  const first = memory.knownPercent === 100 ? t('specs.agent.chat.memory.used', { percent: formatPercent(memory.usedPercent, { locale }) }) : t('specs.agent.chat.memory.above')
  return isNearlyFullOfMessages(messageCount) ? [first, messagesWords(messageCount, t, locale)] : [first]
}

/** Why the panel offers to go on in a new chat. */
export function offerWords(memory: Pick<AgentChatMemory, 'usedPercent' | 'knownPercent'>, messageCount: number, t: Words, locale: string): string {
  if (memory.knownPercent < 100) return t('specs.agent.chat.memory.offerPart')
  return memory.usedPercent >= AGENT_CHAT_LIMITS.goOnPercent ? t('specs.agent.chat.memory.offerSoon') : messagesWords(messageCount, t, locale)
}

/** The summary of the open chat, as its card shows it. */
export interface ShownSummary {
  answer: AgentChatMessage
  state: 'writing' | 'written' | 'failed' | 'stopped'
  /** Nobody asked anything yet: the summary may be corrected, or written again. */
  isOpen: boolean
}

/** Null for a chat that goes on from no other one. Of several (it failed and was asked for again) the last one counts. */
export function shownSummary(messages: readonly AgentChatMessage[]): ShownSummary | null {
  const answer = messages.findLast((m) => m.summary && m.role === 'agent')
  if (!answer) return null
  const state = answer.status === 'streaming' ? 'writing' : answer.status === 'done' ? 'written' : answer.status === 'canceled' ? 'stopped' : 'failed'
  return { answer, state, isOpen: messages.every((m) => m.summary) }
}

/** The text of a summary to correct: a citation stands in it by its name, as it does in the card, and not as its marker. */
export interface SummaryText {
  text: string
  /** What stands for each marker, in the order in which they were put in. */
  links: ReadonlyArray<{ marker: string; name: string }>
}

export function summaryToCorrect(text: string, citations: readonly AgentChatCitation[]): SummaryText {
  const links: { marker: string; name: string }[] = []
  let shown = text
  for (const citation of citations) {
    const { marker } = citation
    if (!marker || !shown.includes(marker)) continue
    const label = citationLabel(citation)
    let name = `[${label}]`
    // two documents of one name, or a name that the text has in brackets already: a number tells them apart
    for (let n = 2; shown.includes(name); n++) name = `[${label} ${n}]`
    shown = shown.split(marker).join(name)
    links.push({ marker, name })
  }
  return { text: shown, links }
}

/**
 * What somebody changed in a summary whose chat was asked its first question elsewhere meanwhile, so that it stays as it is: their words, to
 * copy. Null while it can still be corrected, and when nothing was changed.
 */
export function unusedCorrection(summary: ShownSummary | null, draft: string | null): string | null {
  if (draft === null || !summary || summary.isOpen) return null
  const { text, citations } = summary.answer
  return draft.trim() === '' || draft.trim() === summaryToCorrect(text, citations).text.trim() ? null : draft
}

/** The corrected text as the platform keeps it: a name that was left as it is becomes the link again. */
export function correctedSummary(shown: string, links: SummaryText['links']): string {
  return links.reduceRight((text, { marker, name }) => text.split(name).join(marker), shown)
}
