/**
 * WIS-6: what the look back at a chat (`packages/server-core/src/look-back`) reads of it: its messages, what it cost, and where it works.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */
import type { Message } from '@nexgile/core/types'
import { getSessionPath } from '@nexgile/shared/sessions'
import type { SessionManager } from '../SessionManager'
import { btwRootSessionId, readBtwUsage } from './btw'
import { costWithSubtasks } from './delegation'
import type { ManagedSession } from './managed-session'
import { sessionProjectRoot } from './source-servers'
import { openTurnUsd, tokenUsageNow } from './turn-usage-count'

/** A chat of a workspace, as cheap as it is known. */
export interface ChatInWorkspace {
  id: string
  workspace: { id: string; rootPath: string }
  name: string
  projectId?: string
  /** The folder where the chat itself is kept. */
  path: string
  isWorking: boolean
  lastMessageAt: number
  /** A chat that the app works in, and nobody opens, or a sub-task of another one. */
  isHidden: boolean
}

export interface ChatToLookAt extends ChatInWorkspace {
  /** The folder that it works in. */
  folder: string
  messages: Message[]
  /** What the chat itself cost, with the turn that runs, as Usage shows it; `openUsd` is that turn's part. */
  usd: number
  openUsd: number
  /** What its sub-tasks cost, and theirs. */
  subtasksUsd: number
  /** What its side questions cost: Usage has a line of its own for them. */
  asideUsd: number
  tokens: { input: number; output: number }
}

const inWorkspace = (managed: ManagedSession): ChatInWorkspace => ({
  id: managed.id,
  workspace: { id: managed.workspace.id, rootPath: managed.workspace.rootPath },
  name: managed.name ?? '',
  ...(managed.projectId ? { projectId: managed.projectId } : {}),
  path: getSessionPath(managed.workspace.rootPath, managed.id),
  isWorking: managed.isProcessing,
  lastMessageAt: managed.lastMessageAt ?? 0,
  isHidden: !!managed.hidden || !!managed.parentSessionId,
})

export async function chatToLookAt(this: SessionManager, sessionId: string): Promise<ChatToLookAt | null> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return null
  await this.ensureMessagesLoaded(managed)
  const used = tokenUsageNow(managed)
  const usd = used?.costUsd ?? 0
  return {
    ...inWorkspace(managed),
    folder: sessionProjectRoot(managed),
    messages: managed.messages,
    usd,
    openUsd: openTurnUsd(managed),
    subtasksUsd: Math.max(0, (costWithSubtasks.call(this, managed.id) ?? usd) - usd),
    asideUsd: readBtwUsage(btwRootSessionId(this, managed)).costUsd,
    tokens: { input: used?.inputTokens ?? 0, output: used?.outputTokens ?? 0 },
  }
}

/** The chats of a workspace, the last one first. */
export function chatsOfWorkspace(this: SessionManager, workspaceId: string): ChatInWorkspace[] {
  return [...this.sessions.values()].filter(({ workspace }) => workspace.id === workspaceId).map(inWorkspace).sort((a, b) => b.lastMessageAt - a.lastMessageAt)
}
