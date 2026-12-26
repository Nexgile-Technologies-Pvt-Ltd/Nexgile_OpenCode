/**
 * The chats that hooks with `newChat` start (MSH-20), such as the starter hook "Security scan".
 *
 * An agent saves a file several times in one task. Each save opened a chat of its own, all with the hook's name: one
 * task that wrote a test and repaired it left six chats called "Security scan". A chat now belongs to a hook and a file,
 * and carries the file's name. While it is open, a later save of that file from the same chat goes on in it: into the
 * running answer when there is one, else as its next message.
 *
 * Part of SessionManager.
 */

import { basename } from 'node:path'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'
import { sessionLog } from './runtime'

export interface HookChatRequest {
  hookId: string
  scope: string
  /** The hook's name */
  name: string
  event: string
  prompt: string
  /** The file of a file event, relative to the folder */
  filePath?: string
}

/** The chat a hook started for a file, and how many messages the hook has sent there. */
export interface HookChat {
  sessionId: string
  sent: number
}

/** The chat's name: the hook's, with the file it is about. */
export function hookChatName(request: Pick<HookChatRequest, 'name' | 'filePath'>): string {
  // A path of either platform: hooks see forward slashes, a Windows path may still hold the others
  const file = request.filePath ? basename(request.filePath.replaceAll('\\', '/')) : ''
  return file ? `${request.name}: ${file}` : request.name
}

/**
 * Whether a message of the hook may go into the chat it started. Not when the chat was archived or deleted, nor when the
 * person wrote in it: that conversation is theirs. Without its messages in memory nobody can tell, so not then either.
 */
export function mayGoOnIn(chat: HookChat, session: Pick<ManagedSession, 'messages' | 'messagesLoaded' | 'isArchived'> | undefined): boolean {
  if (!session || session.isArchived || !session.messagesLoaded) return false
  return session.messages.filter(message => message.role === 'user').length <= chat.sent
}

/** Starts the chat of a hook with `newChat`, or goes on in the one it has for the file. */
export async function startHookChat(this: SessionManager, managed: ManagedSession, request: HookChatRequest): Promise<{ sessionId: string }> {
  if (!request.filePath) return startChat(this, managed, request)
  const chats = managed.hookChats ??= new Map<string, Promise<HookChat>>()
  const key = JSON.stringify([request.scope, request.hookId, request.event, request.filePath])
  const earlier = chats.get(key)
  // One after the other, or two saves at once would both start a chat
  const current = (async (): Promise<HookChat> => {
    const open = await earlier?.catch(() => undefined)
    if (!open || !mayGoOnIn(open, this.sessions.get(open.sessionId))) return startChat(this, managed, request)
    void this.sendMessage(open.sessionId, request.prompt).catch((error) => {
      sessionLog.error("[Hooks] a later save did not reach the hook's chat", { sessionId: open.sessionId, error: error instanceof Error ? error.message : String(error) })
    })
    return { sessionId: open.sessionId, sent: open.sent + 1 }
  })()
  chats.set(key, current)
  return { sessionId: (await current).sessionId }
}

async function startChat(manager: SessionManager, managed: ManagedSession, request: HookChatRequest): Promise<HookChat> {
  const { parsePromptReferences } = await import('@nexgile/shared/automations')
  const workingDirectory = managed.workingDirectory
  const { sessionId } = await manager.executePromptAutomation({
    workspaceId: managed.workspace.id,
    workspaceRootPath: managed.workspace.rootPath,
    prompt: request.prompt,
    mentions: parsePromptReferences(request.prompt).mentions,
    automationName: hookChatName(request),
    automationId: `hook:${request.scope}:${request.hookId}`,
    triggerEvent: `hook:${request.event}`,
    ...(workingDirectory && workingDirectory !== managed.workspace.rootPath ? { workingDirectory } : {}),
    waitForCompletion: false,
  })
  return { sessionId, sent: 1 }
}
