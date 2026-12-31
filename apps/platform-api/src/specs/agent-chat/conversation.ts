/**
 * What a chat's agent is told of the conversation so far, in one place: the prompt of the next answer (turns.ts), the ring that
 * says how much of it the agent still knows, and the line above which it reads nothing (LIV-6, memory.ts) all come from here.
 *
 * - `keptInChat` (SRC-15, TRC-9): which files a label, or the person, keeps from the model, and so which answers are left out.
 * - `conversationOf`: the messages as the agent reads them, each with the id of the message it was, in the order of the prompt: a
 *   steer right before the answer that read it (AGT-9), what a question pointed at and the skill it chose by name.
 * - `summaryOf` (LIV-6): the summary with which a chat began that goes on from another one. It is no message of the
 *   conversation: it stands before it and always stays, however long the chat gets.
 */
import type { OrgTx } from '@nexgile/db'
import {
  AGENT_CHAT_KEPT_ANSWER_NOTE,
  AGENT_CHAT_STEER_NOTE,
  agentChatReferenceSummary,
  agentChatSkillSummary,
  type AgentChatTurnMessage,
} from '@nexgile/shared/specs/agent-chat-prompt'
import { keptAmong, keptNotes } from '../../knowledge/labels/kept.ts'
import { askedText } from './asked.ts'
import type { MessageContext } from './context.ts'
import { referenceLabelsOf, type StoredReference } from './references.ts'
import type { AgentChatEnv } from './service.ts'
import { severalInWords } from '../several-answers/links.ts'
import { steersBeforeTheirAnswers, type AgentChatMessageRow } from './store.ts'

/** What people pointed at in a chat, and what its answers read, that a label keeps from the model of `tx` (SRC-15), or that the person left out (TRC-9). */
export async function keptInChat(tx: OrgTx, all: readonly AgentChatMessageRow[], ofChat: MessageContext | null) {
  const named = (m: AgentChatMessageRow, context: MessageContext | null | undefined) => {
    const files = [...(context?.kind === 'knowledgeFile' ? [context.fileId] : []), ...m.references.flatMap((r) => (r.kind === 'knowledgeFile' ? [r.id] : []))]
    const documents = [...(context?.kind === 'document' ? [context.documentId] : []), ...m.references.flatMap((r) => (r.kind === 'document' ? [r.id] : []))]
    return { files, documents }
  }
  const every = all.map((m) => named(m, m.context === undefined ? ofChat : m.context))
  const files = new Set(await keptAmong(tx, [...all.flatMap((m) => m.givenFiles), ...every.flatMap((n) => n.files)], { leftOut: true }))
  const notes = await keptNotes(tx, [...new Set(every.flatMap((n) => n.documents))])
  return {
    /** An answer that read such a file: what it said is not sent again. */
    isKeptAnswer: (m: AgentChatMessageRow) => m.role === 'agent' && m.givenFiles.some((id) => files.has(id)),
    isKeptReference: (r: StoredReference) => (r.kind === 'knowledgeFile' && files.has(r.id)) || (r.kind === 'document' && notes.has(r.id)),
    ofQuestion(question: AgentChatMessageRow, context: MessageContext | null) {
      const { files: ids, documents } = named(question, context)
      return {
        given: [...ids.filter((id) => !files.has(id)), ...documents.filter((id) => !notes.has(id))],
        kept: [...ids.filter((id) => files.has(id)), ...documents.flatMap((id) => notes.get(id) ?? [])],
      }
    },
  }
}

export type KeptInChat = Awaited<ReturnType<typeof keptInChat>>

/** The kill switches that decide what a question's line names besides its words. */
export interface ConversationSwitches {
  references: boolean
  attachments: boolean
  skills: boolean
}

export function conversationSwitches(flagEnabled: AgentChatEnv['flagEnabled'], who: { orgId: string; userId: string }): ConversationSwitches {
  return { references: flagEnabled('specs.agent_chat_references', who), attachments: flagEnabled('specs.agent_chat_attachments', who), skills: flagEnabled('specs.agent_chat_skills', who) }
}

/** A message of the conversation, and the message of the chat that it is. */
export interface ConversationMessage extends AgentChatTurnMessage {
  id: string
}

/** Whether the agent hears of a message at all: not of one that waits, that could not start, or of an answer that failed. */
const isSaid = (m: AgentChatMessageRow) => !m.isSummary && (m.status === 'done' || (m.role === 'agent' && m.status === 'canceled'))

/** `all` as the agent reads it, without the summary with which the chat began. */
export function conversationOf(all: readonly AgentChatMessageRow[], labels: KeptInChat, on: ConversationSwitches): ConversationMessage[] {
  return steersBeforeTheirAnswers(all.filter(isSaid)).map((m) => {
    const pointers = [...(on.references ? referenceLabelsOf(m.references.filter((r) => !labels.isKeptReference(r))) : []), ...(on.attachments ? m.attachments.map((a) => ({ kind: 'attachment', id: a.id, label: a.name })) : [])]
    // AGT-3: an earlier question's skill by name (a new session does not get its text again)
    const chose = m.role === 'person' && on.skills ? m.skills.map((k) => agentChatSkillSummary(k)) : []
    // AGT-9: a steer says it was read by the answer that follows
    const notes = [...(pointers.length > 0 ? [agentChatReferenceSummary(pointers)] : []), ...chose, ...(m.steeredInto ? [AGENT_CHAT_STEER_NOTE] : [])]
    return {
      id: m.id,
      role: m.role,
      // GRN-2: an answer that asked shows its Questions card after its text, so a new session knows what it asked
      text: labels.isKeptAnswer(m) ? AGENT_CHAT_KEPT_ANSWER_NOTE : m.severalResult ? [m.text.trim(), severalInWords(m.severalResult)].join('\n\n') : askedText(m, all),
      ...(notes.length > 0 ? { references: notes.join('\n') } : {}),
    }
  })
}

/** At most this many messages that no answer began to answer are said again. */
const NOT_READ_MAX = 5

/**
 * What the person wrote since the last answer of which anything came (EAS-2, #2276), as the agent reads it. A session that holds the chat
 * may not have it: the server was stopped after the message was stored and before the runner had it, or the runner did not take it.
 * `messages` is what `conversationOf` made of `all`; a message that is sent again with the same words is not said twice.
 */
export function notRead(all: readonly AgentChatMessageRow[], messages: readonly ConversationMessage[], question: string): ConversationMessage[] {
  const from = all.findLastIndex((m) => m.role === 'agent' && (m.status === 'done' || m.text.trim() !== '' || m.stepCount > 0))
  const since = new Set(all.slice(from + 1).map((m) => m.id))
  return messages.filter((m) => m.role === 'person' && since.has(m.id) && m.text.trim() !== '' && m.text.trim() !== question.trim()).slice(-NOT_READ_MAX)
}

/** The answer that wrote the summary with which the chat began (the last one that was asked for), whatever became of it; null for a chat that goes on from no other. */
export const summaryAnswer = (all: readonly AgentChatMessageRow[]): AgentChatMessageRow | null => all.findLast((m) => m.isSummary && m.role === 'agent') ?? null

/** The summary's text as the agent reads it before the conversation; null when there is none, or it was not written to its end. */
export function summaryOf(all: readonly AgentChatMessageRow[], labels: Pick<KeptInChat, 'isKeptAnswer'>): string | null {
  const summary = summaryAnswer(all)
  if (summary?.status !== 'done' || summary.text.trim() === '') return null
  return labels.isKeptAnswer(summary) ? AGENT_CHAT_KEPT_ANSWER_NOTE : summary.text
}
