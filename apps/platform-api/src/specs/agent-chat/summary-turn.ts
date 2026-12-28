/**
 * LIV-6: what the answer gets that writes the summary with which a chat begins, in place of what turns.ts `prepare` reads for a
 * person's question: the conversation of the chat before it, as an answer there would get it, but whole (an answer gets the newest
 * messages only), the summary that chat itself began with, and the documents it was about, by title and marker.
 *
 * Read as the person of both chats and for the model that writes: what a label or the person keeps from it is not in it, and the
 * files that the old answers read are noted on the summary (`given`), so a model that may not have them later does not get what the
 * summary says of them either (conversation.ts `summaryOf`). It has no tool, opens no file and proposes nothing.
 */
import type { OrgTx } from '@nexgile/db'
import { agentChatFitSources, parseAgentChatCitations } from '@nexgile/shared/specs/agent-chat-prompt'
import { AGENT_CHAT_SUMMARY_SOURCE_CHARS, agentChatSummaryPrompt } from '@nexgile/shared/specs/agent-chat-summary'
import type { SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { todayOf } from '../../knowledge/validity/store.ts'
import { turnChanges } from './changes.ts'
import { resolveCitations } from './citations.ts'
import { conversationOf, keptInChat, summaryOf, type ConversationSwitches } from './conversation.ts'
import { readChat, readMessages, type AgentChatRow } from './store.ts'

/** Documents that the prompt names besides those that the conversation itself has a marker for. */
const DOCUMENTS_MAX = 50

export interface SummaryTurn {
  request: Pick<SpecAgentChatRequest, 'prompt' | 'promptWithoutTools' | 'followUp' | 'reads'>
  /** SRC-15: the files whose words may be in the summary, and those that were kept from its model. */
  files: { given: string[]; kept: string[] }
}

/** The chat that `chat` goes on from, while its person still has it. */
async function chatBefore(tx: OrgTx, chat: AgentChatRow): Promise<AgentChatRow | null> {
  const old = chat.continuedFrom ? await readChat(tx, chat.continuedFrom) : null
  return old && !old.deletedAt && old.userId === chat.userId && old.projectId === chat.projectId ? old : null
}

/** What the turn that writes the summary of `chat` sends; null when the chat before it is gone. */
export async function summaryTurn(tx: OrgTx, chat: AgentChatRow, opts: { on: ConversationSwitches; now: Date; maxChars: number }): Promise<SummaryTurn | null> {
  const old = await chatBefore(tx, chat)
  if (!old) return null
  const all = await readMessages(tx, old.id)
  const labels = await keptInChat(tx, all, old.context)
  const messages = conversationOf(all, labels, opts.on)
  const questions = all.filter((m) => m.role === 'person' && !m.isSummary && m.status === 'done').map((m) => ({ m, context: m.context === undefined ? old.context : m.context }))
  const named = questions.map(({ m, context }) => labels.ofQuestion(m, context))
  // what was changed first, then what the questions were about: by title for whoever may read it now (citations.ts)
  const changed = [...(await turnChanges(tx, old.id)).values()].flat().map((d) => d.documentId)
  const asked = questions.flatMap(({ m, context }) => [...(context?.kind === 'document' ? [context.documentId] : []), ...m.references.flatMap((r) => (r.kind === 'document' && !labels.isKeptReference(r) ? [r.id] : []))])
  const kept = new Set(named.flatMap((n) => n.kept))
  const ids = [...new Set([...changed, ...asked])].filter((id) => !kept.has(id)).slice(0, DOCUMENTS_MAX)
  const { citations } = await resolveCitations(tx, { userId: chat.userId, projectId: chat.projectId }, parseAgentChatCitations(ids.map((id) => `[doc:${id}]`).join(' ')))
  const documents = citations.flatMap((c) => (c.kind === 'doc' ? [{ id: c.documentId, title: c.title }] : []))
  const today = await todayOf(tx, opts.now)
  const before = summaryOf(all, labels)
  const prompt = agentChatFitSources((budget) => agentChatSummaryPrompt({ title: old.title, today: today.day, messages, before, documents, budget }), opts.maxChars, AGENT_CHAT_SUMMARY_SOURCE_CHARS)
  return {
    request: { prompt, promptWithoutTools: prompt, followUp: prompt, reads: { places: [] } },
    files: {
      given: [...named.flatMap((n) => n.given), ...all.filter((m) => m.role === 'agent' && !labels.isKeptAnswer(m)).flatMap((m) => m.givenFiles)],
      kept: [...kept],
    },
  }
}
