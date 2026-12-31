/**
 * Who wrote what the agent answers now. Where several people share a workspace, a setting that only its owner may
 * change stays theirs when somebody else asks the agent for it: the session manager tells the check before each tool
 * (shared `agent/core/owner-settings-guard.ts`) whether the owner alone wrote the current request.
 */

import type { Message } from '@nexgile/core/types'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { setTurnFromOwner } from '@nexgile/shared/agent/owner-settings-guard'
import { setSharedChatTurn } from '@nexgile/shared/agent/shared-chat-guard'
import { isFromSharedChat } from '@nexgile/shared/threads/shared-chat'
import { filesOfChat } from '../../shared-chats/files.ts'
import { mayChangeWorkspace } from '../../handlers/message-author.ts'
import type { ManagedSession } from './managed-session.ts'
import { noteSteerPerson, noteTurnPersons } from './turn-persons.ts'

function tellTheCheck(managed: ManagedSession): void {
  const authors = [...managed.turnAuthors ?? []]
  setTurnFromOwner(managed.id, authors.length > 0 && authors.every(author => author !== null && mayChangeWorkspace(author)))
  setSharedChatTurn(managed.id, managed.turnReader && { mayChange: managed.turnReader.mayChange, files: () => filesOfChat(managed.messages, managed.workingDirectory) })
}

/** SHW-4: whether these messages come from people with whom the chat is shared alone. What the least of them may do counts. */
function readerOf(messages: readonly Message[]): ManagedSession['turnReader'] {
  const theirs = messages.filter(isFromSharedChat)
  return theirs.length > 0 ? { mayChange: theirs.every(({ outside }) => outside!.mayChange === true) } : undefined
}

const lastOfPerson = ({ messages }: ManagedSession): Message | undefined => messages.findLast(message => message.role === 'user' && !message.hidden && !message.isQueued)

/** SHW-4: whether the turn that goes on, or the last one, answers somebody with whom the chat is shared alone; after a restart as its messages say. */
export function readerNow(managed: ManagedSession): ManagedSession['turnReader'] {
  if (managed.turnAuthors) return managed.turnReader
  const last = lastOfPerson(managed)
  return readerOf(last ? [last] : [])
}

/** SHW-4: such a person answered a question of this turn in their own words: from here on it does what they say. */
export function noteReaderAnswered(managed: ManagedSession, mayChange: boolean): void {
  managed.turnReader = { mayChange: mayChange && (managed.turnReader?.mayChange ?? true) }
  tellTheCheck(managed)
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
    managed.turnReader = readerOf(sent)
  } else if (!managed.turnAuthors) {
    const last = lastOfPerson(managed)
    managed.turnAuthors = new Set([last ? ownerWords(last) : null])
    managed.turnReader = readerOf(last ? [last] : [])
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
