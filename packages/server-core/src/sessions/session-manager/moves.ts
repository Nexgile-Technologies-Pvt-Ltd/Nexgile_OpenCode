/**
 * A chat that goes on at another computer (CLI-5): what is read of it here, and how one that comes from there is made. The
 * chat is made the way every new chat is made (`createSession`), so the workspace's own rules hold for it: its permission
 * mode, its models, its limits. Only then come the messages, and only when all of it is written is the chat shown.
 *
 * A chat that was here before (CLI-6) keeps its own messages and gets the new ones behind them (`joinMovedChat`). What came
 * waits in a folder inside of the chat's until the messages are written: with that one step the chat has all of it, and the
 * files follow, also after a start in between (`settleMovedChat`).
 *
 * Functions that take `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { storedToMessage, type ChatMoveMark, type Message } from '@nexgile/core/types'
import { isBrowserToolNameOrAlias } from '@nexgile/shared/agent/browser-tool-names'
import { COMPUTER_USE_TOOL_NAME } from '@nexgile/shared/computer-use'
import { isLoopbackHost } from '@nexgile/shared/config/browser-site-policy'
import { looksLikeText } from '@nexgile/shared/chat-moves/keys'
import { withoutKeys } from '@nexgile/shared/chat-moves/record'
import type { ChatMovePack, MoveLacks } from '@nexgile/shared/chat-moves/types'
import { getSessionPath as getSessionStoragePath, loadSession as loadStoredSession, sessionPersistenceQueue, sessionToMarkdown } from '@nexgile/shared/sessions'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import type { ChatSource } from '../../chat-moves/chat'
import { CannotJoinError, type MoreOfChat, type NewChat, type Partner } from '../../chat-moves/take'
import { ofAnotherPlace } from '../../look-back/recorder'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'
import { sessionLog } from './runtime'

export interface ChatToMove extends ChatSource {
  workingDirectory?: string
  additionalDirectories: string[]
  lacks: MoveLacks
  moves: ChatMoveMark[]
  /** Only while it is looked at: a chat that goes does nothing. */
  isWorking: boolean
}

export class ChatIsBusyError extends Error {
  constructor() {
    super('The chat is working. It can move when the answer is there.')
    this.name = 'ChatIsBusyError'
  }
}

/** Reads a chat for its move. Null when there is none; `ChatIsBusyError` while an answer is on its way, unless it is only looked at. */
export async function chatToMove(this: SessionManager, sessionId: string, workspaceId: string, { isLook = false } = {}): Promise<ChatToMove | null> {
  const managed = this.sessions.get(sessionId)
  if (!managed || managed.workspace.id !== workspaceId) return null
  if (managed.isProcessing && !isLook) throw new ChatIsBusyError()
  this.persistSession(managed)
  await sessionPersistenceQueue.flush(sessionId)
  const { rootPath } = managed.workspace
  const stored = loadStoredSession(rootPath, sessionId)
  if (!stored) return null
  const spent = managed.tokenUsage?.costUsd ?? 0
  const sources = loadWorkspaceSources(rootPath).filter(source => (managed.enabledSourceSlugs ?? []).includes(source.config.slug)).map(source => source.config)
  const tools = new Set(stored.messages.map(message => message.toolName).filter(name => name !== undefined))
  return {
    id: sessionId, name: managed.name ?? '', folder: getSessionStoragePath(rootPath, sessionId), messages: stored.messages, createdAt: stored.createdAt,
    settings: {
      ...(managed.codingMode ? { codingMode: true } : {}), ...(managed.modeSlug ? { modeSlug: managed.modeSlug } : {}),
      ...(managed.permissionMode ? { permissionModeAtMost: managed.permissionMode } : {}),
      ...(managed.supervised ? { supervised: true } : {}),
      ...(managed.memoryEnabled === false ? { memoryEnabled: false } : {}),
      // What is left of the limit: the money that was spent here is spent
      ...(managed.costLimitUsd !== undefined ? { costLimitUsd: Math.max(0.01, managed.costLimitUsd - spent) } : {}),
      sources: sources.map(({ slug, name }) => ({ slug, name })),
    },
    ...(managed.workingDirectory ? { workingDirectory: managed.workingDirectory } : {}),
    additionalDirectories: managed.additionalDirectories ?? [],
    lacks: {
      sources: sources.map(({ slug, name, type, mcp }) => ({ slug, name, why: type === 'local' || mcp?.transport === 'stdio' || isHere(mcp?.url) ? 'local' : 'unknown' })),
      browser: [...tools].some(isBrowserToolNameOrAlias),
      computer: tools.has(COMPUTER_USE_TOOL_NAME) || [...tools].some(name => name.endsWith(`__${COMPUTER_USE_TOOL_NAME}`)),
    },
    moves: managed.moves ?? [],
    isWorking: managed.isProcessing,
  }
}

/**
 * CLI-6: a chat that is to go away ends its step first: the command or the edit that is under way is done, and then the agent stops as the
 * person's Stop does it. `now`: it stops at once; null: it need not stop any more. True once the agent does nothing.
 */
export async function endStep(this: SessionManager, sessionId: string, how: 'after_step' | 'now' | null): Promise<boolean> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return true
  managed.endsAfterStep = how === 'after_step' && managed.isProcessing ? true : undefined
  if (how === 'now' && managed.isProcessing && !managed.stopRequested) await this.cancelProcessing(sessionId)
  return !managed.isProcessing
}

/** A step is done. Several commands can run at once: the last of them ends it. */
export async function stepEnded(this: SessionManager, managed: ManagedSession): Promise<void> {
  if (!managed.endsAfterStep || !managed.isProcessing || managed.stopRequested) return
  // Only of this turn: a command that an earlier Stop cut off stays without an end
  const since = managed.turnInFlight?.startedAt ?? 0
  if (managed.messages.some(message => message.role === 'tool' && message.timestamp >= since && !message.parentToolUseId && (message.toolStatus === 'pending' || message.toolStatus === 'executing'))) return
  managed.endsAfterStep = undefined
  await this.cancelProcessing(managed.id)
}

/** An address that only this computer, or its own network, reaches. */
function isHere(address: string | undefined): boolean {
  if (!address) return false
  try {
    const { hostname } = new URL(address)
    return isLoopbackHost(hostname) || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(hostname) || /\.(local|internal|lan)$/i.test(hostname) || !/[.:]/.test(hostname)
  } catch {
    return false
  }
}

/** Makes the chat that came. `personId`: whoever moved it; it works for them, as a chat that they begin does. */
export async function makeMovedChat(this: SessionManager, workspaceId: string, chat: NewChat, personId?: string): Promise<void> {
  const { settings, mark } = chat
  await this.createSession(workspaceId, {
    ...(chat.name ? { name: chat.name } : {}), hidden: true,
    ...(chat.folder ? { workingDirectory: chat.folder } : {}),
    ...(settings.codingMode ? { codingMode: true } : {}), ...(settings.modeSlug ? { modeSlug: settings.modeSlug } : {}),
    ...(settings.memoryEnabled === false ? { memoryEnabled: false } : {}),
    ...(settings.costLimitUsd !== undefined ? { costLimitUsd: settings.costLimitUsd } : {}),
    ...(settings.sources.length ? { enabledSourceSlugs: settings.sources.map(source => source.slug) } : {}),
  }, {
    id: chat.id, emitCreatedEvent: false,
    ...(personId ? { startedBy: personId, worksFor: personId } : {}),
    ...(settings.permissionModeAtMost ? { permissionModeAtMost: settings.permissionModeAtMost } : {}),
  })
  const managed = this.sessions.get(chat.id)
  if (!managed) throw new Error(`The chat ${chat.id} was not made`)
  const { messages } = await chat.fill(getSessionStoragePath(managed.workspace.rootPath, chat.id))
  managed.messages = ofAnotherPlace(messages).map(storedToMessage)
  managed.messagesLoaded = true
  const last = managed.messages.at(-1)
  managed.lastReadMessageId = last?.id
  managed.lastMessageAt = last?.timestamp ?? mark.at
  managed.hasUnread = false
  if (chat.alsoFolders.length) managed.additionalDirectories = chat.alsoFolders
  if (settings.supervised) managed.supervised = true
  managed.hidden = undefined
  // The mark goes to the disk together with the messages: a chat with one is whole
  managed.moves = [mark]
  this.persistSession(managed)
  await this.flushSession(chat.id)
  this.notifySessionCreated(managed.workspace.id, chat.id)
  sessionLog.info(`[move] A chat came: ${chat.id} (${managed.messages.length} messages)`)
}

/** The folders in which a chat works; null when there is no such chat here. */
export function foldersOfChat(this: SessionManager, sessionId: string, workspaceId: string): string[] | null {
  const managed = this.sessions.get(sessionId)
  if (!managed || managed.workspace.id !== workspaceId) return null
  return [managed.workingDirectory, ...(managed.additionalDirectories ?? [])].filter(folder => folder !== undefined)
}

/** Whether a chat that came is there with everything that this move brought. */
export function hasMovedChat(this: SessionManager, sessionId: string, moveId: string): boolean {
  return this.sessions.get(sessionId)?.moves?.some(move => move.id === moveId) ?? false
}

/** Words of the app about a chat: with only these behind the last common message, nobody went on in it. */
const WORDS_OF_THE_APP = new Set<Message['role']>(['info', 'status', 'warning', 'error', 'auth-request'])

function wentOnAfter(managed: ManagedSession, messageId: string | null): boolean {
  if (managed.isProcessing || managed.messageQueue.length > 0) return true
  const at = messageId === null ? -1 : managed.messages.findIndex(message => message.id === messageId)
  // Taken back to a message before it: that is another way than the one of the other side
  if (messageId !== null && at === -1) return true
  return managed.messages.slice(at + 1).some(message => !WORDS_OF_THE_APP.has(message.role))
}

/** The chat here that went out with one of these moves, or came with it: the last move that both have says up to where they are one. */
export async function partnerOfMoves(this: SessionManager, workspaceId: string, moves: NonNullable<ChatMovePack['chat']['moves']>): Promise<Partner | null> {
  for (const move of moves.toReversed()) {
    for (const managed of this.sessions.values()) {
      if (managed.workspace.id !== workspaceId || managed.hidden) continue
      const mark = managed.moves?.find(one => one.id === move.id && one.cameAs === undefined)
      if (!mark) continue
      await this.ensureMessagesLoaded(managed)
      return { chatId: managed.id, after: mark.lastMessageId, wentOn: wentOnAfter(managed, mark.lastMessageId) }
    }
  }
  return null
}

const waitingFolder = (chatFolder: string, moveId: string): string => join(chatFolder, `.moved-${moveId}`)

/** Puts what came behind the messages that are here, and lets the chat go on where it came to. */
export async function joinMovedChat(this: SessionManager, workspaceId: string, chat: MoreOfChat): Promise<void> {
  const managed = this.sessions.get(chat.id)
  if (!managed || managed.workspace.id !== workspaceId) throw new CannotJoinError()
  await this.ensureMessagesLoaded(managed)
  const folder = getSessionStoragePath(managed.workspace.rootPath, chat.id)
  const waiting = waitingFolder(folder, chat.mark.id)
  await rm(waiting, { recursive: true, force: true })
  await mkdir(waiting, { recursive: true })
  const { messages } = await chat.fill(folder, waiting)
  // An engine that still runs would go on writing its own record
  if (!wentOnAfter(managed, chat.after)) await this.disposeManagedAgentRuntime(managed, 'a chat that comes back')
  const known = messages.findIndex(message => message.id === chat.after)
  if (known === -1 || wentOnAfter(managed, chat.after)) {
    await rm(waiting, { recursive: true, force: true })
    throw new CannotJoinError()
  }

  // From here to the end of the write nothing waits, so nobody can write into the chat in between
  managed.messages = [...managed.messages, ...ofAnotherPlace(messages.slice(known + 1)).map(storedToMessage)]
  managed.moves = [...(managed.moves ?? []), chat.mark]
  managed.messagesLoaded = true
  const last = managed.messages.at(-1)
  managed.lastReadMessageId = last?.id
  managed.lastMessageAt = last?.timestamp ?? chat.mark.at
  managed.lastFinalMessageId = managed.messages.findLast(message => message.role === 'assistant' && !message.isIntermediate)?.id
  managed.hasUnread = false
  if (chat.folder) managed.workingDirectory = chat.folder
  if (chat.alsoFolders.length) managed.additionalDirectories = chat.alsoFolders
  // What the person lets it cost holds for both sides together: over there it was the rest
  if (chat.settings.costLimitUsd !== undefined && managed.costLimitUsd !== undefined) managed.costLimitUsd = (managed.tokenUsage?.costUsd ?? 0) + chat.settings.costLimitUsd
  // The engine reads the record that came, and not its own of before
  managed.sdkSessionId = undefined
  managed.sdkCwd = chat.folder ?? managed.sdkCwd
  managed.branchFromMessageId = undefined
  managed.branchContextStrategy = undefined
  managed.branchFromSdkSessionId = undefined
  managed.branchFromSessionPath = undefined
  managed.branchFromSdkCwd = undefined
  managed.branchFromSdkTurnId = undefined
  managed.branchSeedApplied = undefined
  this.persistSession(managed)
  await this.flushSession(chat.id)
  settleMovedChat(folder, managed.moves)
  this.sendEvent({ type: 'messages_restored', sessionId: chat.id }, workspaceId)
  this.sendEvent({ type: 'session_metadata_changed', sessionId: chat.id, changes: { moves: managed.moves } }, workspaceId)
  if (chat.folder) this.sendEvent({ type: 'working_directory_changed', sessionId: chat.id, workingDirectory: chat.folder }, workspaceId)
  sessionLog.info(`[move] A chat came back: ${chat.id} (${messages.length - known - 1} new messages)`)
}

/** Takes away what waits for a move that did not end. */
export async function forgetMove(this: SessionManager, sessionId: string, moveId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed && !hasMovedChat.call(this, sessionId, moveId)) await rm(waitingFolder(getSessionStoragePath(managed.workspace.rootPath, sessionId), moveId), { recursive: true, force: true })
}

/**
 * Puts the files that came to their places, when the chat has the messages that belong to them; else it throws them away. Without
 * waiting for anything, since it runs before the first word is said in the chat after a start.
 */
export function settleMovedChat(chatFolder: string, moves: readonly ChatMoveMark[] | undefined): void {
  if (!moves?.length || !existsSync(chatFolder)) return
  for (const name of readdirSync(chatFolder)) {
    const moveId = /^\.moved-(.+)$/.exec(name)?.[1]
    if (!moveId) continue
    const waiting = join(chatFolder, name)
    if (moves.some(move => move.id === moveId)) for (const path of filesIn(waiting)) putInPlace(join(waiting, path), join(chatFolder, path))
    rmSync(waiting, { recursive: true, force: true })
  }
}

const filesIn = (folder: string, at = ''): string[] => readdirSync(join(folder, at), { withFileTypes: true }).flatMap(entry => {
  const path = join(at, entry.name)
  return entry.isDirectory() ? filesIn(folder, path) : [path]
})

function putInPlace(from: string, to: string): void {
  // A key was left out of what went away. When nothing else changed in the file, the one with the key stays
  if (existsSync(to) && isSameWithoutKeys(from, to)) return
  mkdirSync(dirname(to), { recursive: true })
  renameSync(from, to)
}

const COMPARED_BYTES = 8 * 1024 * 1024
function isSameWithoutKeys(came: string, here: string): boolean {
  if (statSync(here).size > COMPARED_BYTES || statSync(came).size > COMPARED_BYTES) return false
  const bytes = readFileSync(here)
  return looksLikeText(bytes) && withoutKeys(bytes.toString('utf8')) === readFileSync(came, 'utf8')
}

/** Says in a chat that went on here that the other half of it came as a chat of its own. */
export async function tellBeside(this: SessionManager, sessionId: string, mark: ChatMoveMark): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return
  await this.ensureMessagesLoaded(managed)
  await markChatMoved.call(this, sessionId, mark.id, { ...mark, lastMessageId: managed.messages.findLast(message => !message.isQueued)?.id ?? null })
}

/**
 * Keeps on this side that a chat went on elsewhere, or takes the mark away again (`null`). It is on the disk when this ends: whoever
 * then throws the record of the move away would otherwise lose the mark with a program that ends, and the chat would come back as a second one.
 */
export async function markChatMoved(this: SessionManager, sessionId: string, moveId: string, mark: ChatMoveMark | null): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return
  const others = (managed.moves ?? []).filter(move => move.id !== moveId)
  if (mark === null && others.length === (managed.moves ?? []).length) return
  managed.moves = mark ? [...others, mark] : others.length ? others : undefined
  this.persistSession(managed)
  this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { moves: managed.moves ?? [] } }, managed.workspace.id)
  await this.flushSession(sessionId)
}

const RECENT_CHARS = 32_000

/**
 * What the agent has to be told about its move, once. An engine that can not read the record of the other one gets the end
 * of the conversation with it, and the whole of it as a file.
 */
export function moveNoteOf(managed: Pick<ManagedSession, 'id' | 'name' | 'workspace' | 'messages' | 'moves'>, hasRecord: boolean): string | null {
  const mark = managed.moves?.findLast(move => move.note)
  if (!mark?.note) return null
  const common = managed.messages.slice(0, managed.messages.findIndex(message => message.id === mark.lastMessageId) + 1)
  if (hasRecord || common.length === 0) return mark.note
  const whole = join(getSessionStoragePath(managed.workspace.rootPath, managed.id), 'data', 'earlier-conversation.md')
  try {
    mkdirSync(dirname(whole), { recursive: true })
    writeFileSync(whole, sessionToMarkdown({ id: managed.id, name: managed.name, messages: common }, { maxToolResultChars: 20_000 }).markdown)
  } catch (error) {
    sessionLog.warn('[move] The earlier conversation could not be written:', error)
  }
  const recent = common.filter(message => (message.role === 'user' || message.role === 'assistant') && !message.isIntermediate).map(message => `${message.role}: ${message.content}`).join('\n\n').slice(-RECENT_CHARS)
  return `${mark.note}\n<earlier_conversation file=${JSON.stringify(whole)}>\nThis is its end. The whole of it, with every step, is in the file.\n\n${recent}\n</earlier_conversation>`
}

export function moveNoteTold(this: SessionManager, managed: ManagedSession): void {
  if (!managed.moves?.some(move => move.note)) return
  managed.moves = managed.moves.map(({ note: _, ...move }) => move)
  this.persistSession(managed)
}
