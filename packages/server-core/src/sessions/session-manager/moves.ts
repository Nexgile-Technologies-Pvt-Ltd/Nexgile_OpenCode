/**
 * A chat that goes on at another computer (CLI-5): what is read of it here, and how one that comes from there is made. The
 * chat is made the way every new chat is made (`createSession`), so the workspace's own rules hold for it: its permission
 * mode, its models, its limits. Only then come the messages, and only when all of it is written is the chat shown.
 *
 * Functions that take `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { storedToMessage, type ChatMoveMark } from '@nexgile/core/types'
import { isBrowserToolNameOrAlias } from '@nexgile/shared/agent/browser-tool-names'
import { COMPUTER_USE_TOOL_NAME } from '@nexgile/shared/computer-use'
import { isLoopbackHost } from '@nexgile/shared/config/browser-site-policy'
import type { MoveLacks } from '@nexgile/shared/chat-moves/types'
import { getSessionPath as getSessionStoragePath, loadSession as loadStoredSession, sessionPersistenceQueue, sessionToMarkdown } from '@nexgile/shared/sessions'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import type { ChatSource } from '../../chat-moves/chat'
import type { NewChat } from '../../chat-moves/take'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'
import { sessionLog } from './runtime'

export interface ChatToMove extends ChatSource {
  workingDirectory?: string
  additionalDirectories: string[]
  lacks: MoveLacks
  moves: ChatMoveMark[]
}

export class ChatIsBusyError extends Error {
  constructor() {
    super('The chat is working. It can move when the answer is there.')
    this.name = 'ChatIsBusyError'
  }
}

/** Reads a chat for its move. Null when there is none; `ChatIsBusyError` while an answer is on its way. */
export async function chatToMove(this: SessionManager, sessionId: string, workspaceId: string): Promise<ChatToMove | null> {
  const managed = this.sessions.get(sessionId)
  if (!managed || managed.workspace.id !== workspaceId) return null
  if (managed.isProcessing) throw new ChatIsBusyError()
  this.persistSession(managed)
  await sessionPersistenceQueue.flush(sessionId)
  const { rootPath } = managed.workspace
  const stored = loadStoredSession(rootPath, sessionId)
  if (!stored) return null
  const spent = managed.tokenUsage?.costUsd ?? 0
  const sources = loadWorkspaceSources(rootPath).filter(source => (managed.enabledSourceSlugs ?? []).includes(source.config.slug)).map(source => source.config)
  const tools = new Set(stored.messages.map(message => message.toolName).filter(name => name !== undefined))
  return {
    id: sessionId, name: managed.name ?? '', folder: getSessionStoragePath(rootPath, sessionId), messages: stored.messages,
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
  }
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
  managed.messages = messages.map(storedToMessage)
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

/** Whether a chat that came is there with everything. */
export function hasMovedChat(this: SessionManager, sessionId: string): boolean {
  return (this.sessions.get(sessionId)?.moves?.length ?? 0) > 0
}

/** Keeps on this side that a chat went on elsewhere, or takes the mark away again (`null`). */
export function markChatMoved(this: SessionManager, sessionId: string, moveId: string, mark: ChatMoveMark | null): void {
  const managed = this.sessions.get(sessionId)
  if (!managed) return
  const others = (managed.moves ?? []).filter(move => move.id !== moveId)
  if (mark === null && others.length === (managed.moves ?? []).length) return
  managed.moves = mark ? [...others, mark] : others.length ? others : undefined
  this.persistSession(managed)
  this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { moves: managed.moves ?? [] } }, managed.workspace.id)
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
