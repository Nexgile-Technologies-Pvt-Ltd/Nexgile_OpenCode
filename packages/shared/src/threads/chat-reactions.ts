/**
 * Emoji reactions in the project chat: the person's on their own and the coordinator's messages,
 * and the coordinator's own (`by: 'agent'`, at most one) on the person's. They live on the
 * message's line of `chat.jsonl` (`reactions`). Pure: safe to import anywhere.
 */

import type { MessageAuthor, MessageReaction } from '@nexgile/core/types'
import { setAgentReaction, togglePersonReaction } from '../reactions/index.ts'
import type { ProjectChatEntry } from './types.ts'

type ReactableEntry = Extract<ProjectChatEntry, { kind: 'user_message' | 'coordinator_message' }>

/** Whether a reaction can go on this entry: a message of the person's (not deleted) or the coordinator's. */
export function isReactableEntry(entry: ProjectChatEntry): entry is ReactableEntry {
  return (entry.kind === 'user_message' && !entry.deletedAt) || entry.kind === 'coordinator_message'
}

function withReactions(entry: ReactableEntry, reactions: MessageReaction[]): ReactableEntry {
  const { reactions: _old, ...rest } = entry
  return (reactions.length > 0 ? { ...rest, reactions } : rest) as ReactableEntry
}

/**
 * The chat with the person's `emoji` added to entry `entryId`, or taken back. Null when the entry
 * is gone or takes no reactions, `emoji` is not one emoji, or the message is full. `person` is who
 * it is, where several people share the workspace.
 */
export function toggleChatReaction(
  entries: readonly ProjectChatEntry[],
  entryId: string,
  emoji: string,
  now: number,
  person?: MessageAuthor,
): { entries: ProjectChatEntry[]; entry: ReactableEntry } | null {
  const target = entries.find(e => e.id === entryId)
  if (!target || !isReactableEntry(target)) return null
  const result = togglePersonReaction(target.reactions, emoji, person, now)
  if (!result) return null
  const next = withReactions(target, result.reactions)
  return { entries: entries.map(e => (e.id === entryId ? next : e)), entry: next }
}

/** The chat with the coordinator's reaction on the person's message `entryId` set to `emoji`. Null when that message is gone. */
export function setCoordinatorChatReaction(
  entries: readonly ProjectChatEntry[],
  entryId: string,
  emoji: string,
  now: number,
): { entries: ProjectChatEntry[]; entry: ReactableEntry } | null {
  const target = entries.find(e => e.id === entryId)
  if (!target || target.kind !== 'user_message' || target.deletedAt) return null
  const next = withReactions(target, setAgentReaction(target.reactions, emoji, now))
  return { entries: entries.map(e => (e.id === entryId ? next : e)), entry: next }
}

/**
 * How the coordinator's wake shows a message's reactions after its line: data, never an ask
 * (` [reactions: the person 👍; you 👀]`), or '' when it has none.
 */
export function chatReactionsNote(reactions: readonly MessageReaction[] | undefined): string {
  if (!reactions?.length) return ''
  const person = [...new Set(reactions.filter(r => r.by === 'person').map(r => r.emoji))]
  const agent = [...new Set(reactions.filter(r => r.by === 'agent').map(r => r.emoji))]
  const parts: string[] = []
  if (person.length) parts.push(`the person ${person.join(' ')}`)
  if (agent.length) parts.push(`you ${agent.join(' ')}`)
  return ` [reactions: ${parts.join('; ')}]`
}
