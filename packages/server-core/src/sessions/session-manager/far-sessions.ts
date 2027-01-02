/**
 * Chats that are on another machine (MCH-2, issue #2327): a thread that works on a machine of its own has its chat there, and so have the
 * tasks that it hands on. The workspace shows them as that machine told them (`farThread`): it reads them, and starts no turn in them.
 *
 * - On the thread's machine: `sessionPicture` is what a chat is now, for `ToldChat` (threads/far/chats.ts), which tells what changed.
 * - In the workspace: `takeFarSession` puts what was told into the chat here, and `keepFarSession` makes it one of this machine again.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */
import { setPermissionMode } from '@nexgile/shared/agent'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { pickSessionFields, sessionPersistenceQueue, type SessionTokenUsage } from '@nexgile/shared/sessions'
import type { Message, StoredAttachment } from '@nexgile/core/types'
import type { SendMessageOptions, Session } from '@nexgile/shared/protocol'
import type { FileAttachment } from '@nexgile/shared/utils'
import { createManagedSession, type ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import type { SessionManager } from '../SessionManager'

export const FAR_SESSION_TAKES_NOTHING = 'This chat is on the machine of its thread. Nothing can be sent to it from here.'

/** What a chat waits for the person with. */
export type SessionAsks = Pick<Session, 'pendingPermissions' | 'pendingUserQuestions' | 'pendingElicitations'>

/** A chat as it is now, without its messages. */
export interface SessionPicture {
  id: string
  /** Its kept fields, its use of tokens, and what lists show of its last message. */
  fields: Record<string, unknown>
  isProcessing: boolean
  asks?: SessionAsks
}

/** What the workspace knows of a chat that is on another machine, besides what a chat of its own has. */
export interface FarChatState {
  isProcessing: boolean
  asks?: SessionAsks
}

/** What the workspace says of a chat, whatever the other machine says. `turnInFlight` names a process of that machine. */
const OF_THE_WORKSPACE: ReadonlySet<string> = new Set([
  'id', 'workspaceRootPath', 'farThread', 'isFlagged', 'sessionStatus', 'labels', 'lastReadMessageId', 'hasUnread', 'sharedUrl', 'sharedId', 'isArchived', 'archivedAt',
  'projectId', 'projectOverride', 'kanbanColumn', 'turnInFlight', 'turnCutOff',
])
/** Told beside the kept fields. */
const SHOWN_IN_LISTS = ['tokenUsage', 'preview', 'lastMessageRole', 'lastFinalMessageId', 'lastTurnStopped'] as const

/** The chats of a workspace, oldest first, those of agents' tasks too. */
export function sessionIdsOf(this: SessionManager, workspaceId: string): string[] {
  return [...this.sessions.values()].filter(m => m.workspace.id === workspaceId).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)).map(m => m.id)
}

/** What a chat is now, and its messages themselves (they are not copied: read them at once). Undefined while its messages are not read from the disk. */
export function sessionPicture(this: SessionManager, sessionId: string): { picture: SessionPicture; messages: readonly Message[] } | undefined {
  const managed = this.sessions.get(sessionId)
  if (!managed?.messagesLoaded) return undefined
  const fields: Record<string, unknown> = { ...pickSessionFields(managed) }
  for (const key of OF_THE_WORKSPACE) if (key !== 'hasUnread') delete fields[key]
  for (const key of SHOWN_IN_LISTS) if (managed[key] !== undefined) fields[key] = managed[key]
  const asks = this.pendingSessionInputs(sessionId)
  return {
    picture: {
      id: sessionId, fields, isProcessing: managed.isProcessing,
      ...(Object.values(asks).some(list => list?.length) ? { asks } : {}),
    },
    messages: managed.messages,
  }
}

/** A chat's messages from `from` on are `messages`; the ones before stay. */
export interface FarSessionNews {
  threadId: string
  picture: SessionPicture
  from: number
  messages: readonly Message[]
}

/** Puts what a thread's machine told into the chat here. One that is not here yet is made. False: it has fewer messages than `from`, so it has to be told whole. */
export function takeFarSession(this: SessionManager, workspaceId: string, news: FarSessionNews): boolean {
  const { picture, threadId, from } = news
  let managed = this.sessions.get(picture.id)
  const isNew = !managed
  if (!managed) {
    if (from > 0) return false
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace ${workspaceId} not found`)
    managed = createManagedSession({ id: picture.id, createdAt: Date.now() }, workspace, { messagesLoaded: true, farThread: threadId })
    this.sessions.set(picture.id, managed)
  }
  if (from > 0 && (!managed.messagesLoaded || managed.messages.length < from)) return false
  const before = { lastFinal: managed.lastFinalMessageId, hasUnread: !!managed.hasUnread }
  managed.farThread = threadId
  managed.messages.length = from
  managed.messages.push(...news.messages)
  managed.messagesLoaded = true
  managed.messageQueue = []
  takeFields(managed, picture.fields)
  if (isNew) managed.projectId = typeof picture.fields.projectId === 'string' ? picture.fields.projectId : managed.projectId
  managed.far = { isProcessing: picture.isProcessing, ...(picture.asks ? { asks: picture.asks } : {}) }
  setPermissionMode(managed.id, managed.permissionMode ?? 'ask', { changedBy: 'restore' })
  if (picture.fields.hasUnread === true && managed.lastFinalMessageId !== before.lastFinal && !this.isSessionBeingViewed(managed.id)) managed.hasUnread = true
  this.persistSession(managed)
  if (isNew) {
    this.automationSystems.get(managed.workspace.rootPath)?.setInitialSessionMetadata(managed.id, {
      permissionMode: managed.permissionMode, labels: managed.labels, isFlagged: managed.isFlagged, sessionStatus: managed.sessionStatus, sessionName: managed.name,
    })
    this.notifySessionCreated(managed.workspace.id, managed.id)
    sessionLog.info(`Chat ${managed.id} is on the machine of thread ${threadId}`)
  }
  if (!!managed.hasUnread !== before.hasUnread) this.emitUnreadSummaryChanged()
  return true
}

function takeFields(managed: ManagedSession, fields: Record<string, unknown>): void {
  const target = managed as unknown as Record<string, unknown>
  for (const key of [...Object.keys(pickSessionFields(managed)), ...SHOWN_IN_LISTS]) {
    if (!OF_THE_WORKSPACE.has(key) && !(key in fields)) delete target[key]
  }
  for (const [key, value] of Object.entries(fields)) if (!OF_THE_WORKSPACE.has(key)) target[key] = value
  managed.tokenUsage = fields.tokenUsage as SessionTokenUsage | undefined
}

/** What is sent to a chat that is on another machine. */
export interface FarSend {
  sessionId: string
  message: string
  attachments?: FileAttachment[]
  storedAttachments?: StoredAttachment[]
  options?: SendMessageOptions
}

/** Hands a message on to the machine of its thread, and returns the name that the message has until that machine says its own. Throws when it cannot. */
export type FarSender = (threadId: string, send: FarSend) => string

/** `messages` were handed on and are not in the chat yet: whoever reads the chat sees them at its end, as waiting. */
export function showWaitingInFarSession(this: SessionManager, sessionId: string, messages: readonly Message[]): void {
  const managed = this.sessions.get(sessionId)
  if (!managed?.farThread) return
  const known = new Set(managed.farWaiting?.map(message => message.id))
  managed.farWaiting = messages.length ? [...messages] : undefined
  for (const message of messages) {
    if (!known.has(message.id)) this.sendEvent({ type: 'user_message', sessionId, message, status: 'queued', optimisticMessageId: message.id }, managed.workspace.id)
  }
}

/**
 * The chat as whoever reads it sees it. The machine of a thread tells its chat before the workspace hears what that machine took, or while the
 * workspace still writes: what waits is left out as soon as the chat has it (`Message.sentAs`), so nothing stands there twice.
 */
export function messagesWithWaiting({ messages, farWaiting }: Pick<ManagedSession, 'messages' | 'farWaiting'>): Message[] {
  if (!farWaiting) return messages
  const sent = new Set(messages.map(message => message.sentAs))
  return [...messages, ...farWaiting.filter(message => !message.sentAs || !sent.has(message.sentAs))]
}

/** The machine is not reached: nothing runs in the chat as far as this workspace knows, and nobody can be answered. */
export function restFarSession(this: SessionManager, sessionId: string): void {
  const managed = this.sessions.get(sessionId)
  if (!managed?.farThread || !managed.far) return
  const was = managed.far
  managed.far = undefined
  if (was.isProcessing) this.sendEvent({ type: 'complete', sessionId, ...(managed.tokenUsage ? { tokenUsage: managed.tokenUsage } : {}) }, managed.workspace.id)
}

/** The chat is one of this machine from now on: its thread works here. */
export async function keepFarSession(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed?.farThread) return
  await this.ensureMessagesLoaded(managed)
  managed.farThread = undefined
  managed.far = undefined
  managed.farWaiting = undefined
  this.persistSession(managed)
  await this.flushSession(sessionId)
  // What waited in it is taken up as after a restart
  managed.messagesLoaded = false
  await this.ensureMessagesLoaded(managed)
}

/** On the disk, all that was told. */
export async function settleFarSessions(sessionIds: readonly string[]): Promise<void> {
  await Promise.all(sessionIds.map(id => sessionPersistenceQueue.flush(id)))
}

/** The thread whose machine has this chat. */
export function farThreadOf(this: SessionManager, sessionId: string): string | undefined {
  return this.sessions.get(sessionId)?.farThread
}
