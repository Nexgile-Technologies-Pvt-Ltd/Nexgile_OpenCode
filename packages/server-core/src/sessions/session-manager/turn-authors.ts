/**
 * Who wrote what the agent answers now. Where several people share a workspace, a setting that only its owner may
 * change stays theirs when somebody else asks the agent for it: the session manager tells the check before each tool
 * (shared `agent/core/owner-settings-guard.ts`) whether the owner alone wrote the current request.
 */

import type { Message } from '@nexgile/core/types'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { setTurnFromOwner } from '@nexgile/shared/agent/owner-settings-guard'
import { mayChangeWorkspace } from '../../handlers/message-author.ts'
import type { ManagedSession } from './managed-session.ts'
import { noteSteerPerson, noteTurnPersons } from './turn-persons.ts'

function tellTheCheck(managed: ManagedSession): void {
  const authors = [...managed.turnAuthors ?? []]
  setTurnFromOwner(managed.id, authors.length > 0 && authors.every(author => author !== null && mayChangeWorkspace(author)))
}

/** Who wrote it in the app: words of somebody else, and words from outside (DOR-1), change no setting that is the owner's alone. */
const ownerWords = (words: Pick<Message, 'sender' | 'outside' | 'author'>): string | null => (words.sender || words.outside ? null : words.author?.id ?? null)

/**
 * A turn begins with these messages of the chat (several when queued ones are sent together). A message the app adds
 * by itself (a finished background task, a retry, an accepted plan) goes on with the request before it, whose authors
 * stay; after a restart they are those of the last message a person wrote.
 */
export function noteTurnAuthors(managed: ManagedSession, messageIds: readonly string[], options?: SendMessageOptions): void {
  const sent = managed.messages.filter(message => messageIds.includes(message.id))
  noteTurnPersons(managed, sent)
  if (!options?.hidden || options.author) {
    managed.turnAuthors = new Set(sent.map(ownerWords))
  } else if (!managed.turnAuthors) {
    const last = managed.messages.findLast(message => message.role === 'user' && !message.hidden && !message.isQueued)
    managed.turnAuthors = new Set([last ? ownerWords(last) : null])
  }
  tellTheCheck(managed)
}

/** A message was given to the running turn: from now on it answers that person too. */
export function noteSteerAuthor(managed: ManagedSession, options?: SendMessageOptions): void {
  noteSteerPerson(managed, options)
  if (options?.hidden && !options.author) return
  ;(managed.turnAuthors ??= new Set()).add(ownerWords(options ?? {}))
  tellTheCheck(managed)
}
