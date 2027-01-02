/**
 * What the list of all work (CLI-8, `packages/server-core/src/all-work`) reads of the chats: what each one is now, without its
 * messages. A chat whose messages are not loaded says nothing of its last words and of what it does.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */
import type { BoundPr } from '@nexgile/shared/protocol'
import type { TurnWaitedFor } from '@nexgile/shared/sessions'
import type { ManagedSession } from './managed-session'
import type { SessionAsks } from './far-sessions'
import { pendingSessionInputs } from './queries'
import { tokenUsageNow } from './turn-usage-count'
import { turnNeverBegan, turnWasCutOff } from './unfinished-turn'
import type { SessionManager } from '../SessionManager'

export interface ChatNow {
  id: string
  title: string | null
  /** It is in no list, and what it belongs to speaks for it. */
  isHidden: boolean
  /** The chat that started it. */
  parentId: string | null
  isArchived: boolean
  /** It went on somewhere else (CLI-5, CLI-6), and nobody wrote here since. */
  hasMoved: boolean
  isEmpty: boolean
  isProcessing: boolean
  asks: SessionAsks
  /** What its last turn ended with that needs a person. */
  endedWith: 'plan' | 'sign_in' | 'error' | 'stop' | null
  /** With `stop`: what it had asked somebody when its program or its workspace stopped. */
  waitedFor?: TurnWaitedFor | null
  doing: string | null
  /** The last answer or error, and which one it is; `text` null while the messages are not loaded. */
  last: { id: string | null; text: string | null }
  folder: string | null
  projectId: string | null
  costUsd: number
  pullRequest: BoundPr | null
  startedAt: number
  /** When its turn began, or its last message came. */
  changedAt: number
}

/** A step that is under way, in the words that the chat shows for it. */
export function doingOf({ isProcessing, messages }: ManagedSession): string | null {
  if (!isProcessing) return null
  for (let i = messages.length - 1; i >= 0; i--) {
    const { role, toolStatus, toolIntent, toolDisplayName, toolDisplayMeta, toolName } = messages[i]!
    if (role === 'user') return null
    if (role === 'tool' && (toolStatus === 'executing' || toolStatus === 'pending')) return toolIntent || toolDisplayName || toolDisplayMeta?.displayName || toolName || null
  }
  return null
}

/** A program or a workspace that stopped in the middle of a turn ended it too, also while nobody opened the chat since. */
function endOf(managed: ManagedSession): ChatNow['endedWith'] {
  const { isProcessing, lastMessageRole, pendingAuthRequestId, lastTurnStopped, turnCutOff } = managed
  if (isProcessing) return null
  if (pendingAuthRequestId) return 'sign_in'
  if (lastMessageRole === 'plan' || lastMessageRole === 'error') return lastMessageRole
  return lastTurnStopped || turnCutOff || turnWasCutOff(managed) || turnNeverBegan(managed) ? 'stop' : null
}

function lastWordsOf({ messages, lastFinalMessageId, lastMessageRole }: ManagedSession): ChatNow['last'] {
  const said = messages.findLast(({ role, isIntermediate }) => (lastMessageRole === 'error' ? role === 'error' : (role === 'assistant' || role === 'plan') && !isIntermediate))
  return said ? { id: said.id, text: said.content } : { id: lastFinalMessageId ?? null, text: null }
}

export function chatsNow(this: SessionManager, workspaceId: string): ChatNow[] {
  const chats: ChatNow[] = []
  for (const managed of this.sessions.values()) {
    if (managed.workspace.id !== workspaceId) continue
    const { id, name, preview, moves, far, messages, turnInFlight, turnCutOff } = managed
    // While Nexgile stops, the turn that waits for somebody is over: what it waited for is kept, and the list says so before the workspace sleeps
    const waitsNoMore = this.quitting && !!turnInFlight?.waitedFor
    const isProcessing = !waitsNoMore && (managed.isProcessing || !!far?.isProcessing)
    const moved = moves?.at(-1)
    const createdAt = managed.createdAt ?? managed.lastMessageAt
    chats.push({
      id,
      title: name || preview || null,
      isHidden: !!managed.hidden || !!managed.taskDraft,
      parentId: managed.parentSessionId ?? null,
      isArchived: !!managed.isArchived,
      hasMoved: moved?.way === 'out' && (managed.lastMessageAt || 0) <= moved.at,
      isEmpty: messages.length === 0 && !managed.messageCount,
      isProcessing,
      asks: waitsNoMore ? {} : pendingSessionInputs.call(this, id),
      endedWith: endOf(managed),
      waitedFor: isProcessing ? null : (turnCutOff ?? turnInFlight)?.waitedFor ?? null,
      doing: doingOf(managed),
      last: lastWordsOf(managed),
      folder: managed.workingDirectory ?? null,
      projectId: managed.projectId ?? null,
      costUsd: tokenUsageNow(managed)?.costUsd ?? 0,
      pullRequest: managed.boundPrs?.at(-1) ?? null,
      startedAt: createdAt || 0,
      changedAt: (isProcessing ? turnInFlight?.startedAt : undefined) ?? (managed.lastMessageAt || createdAt || 0),
    })
  }
  return chats
}
