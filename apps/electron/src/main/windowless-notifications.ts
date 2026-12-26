/**
 * Desktop notifications of the chats that no window shows.
 *
 * A window sends the notifications of its own workspace's chats (`useNotifications.ts` in
 * packages/app-ui). With the window closed the app goes on in the tray, and a chat of a workspace
 * that is not open runs on as well: a schedule, or an agent that is not finished. Then nobody was
 * told that it finished, failed or waits for an answer. The main process sends those.
 */
import type { EventSink } from '@nexgile/server-core/transport'
import type { NotificationKind } from '@nexgile/shared/config/notification-types'
import { classifyTurnEnd, needsInputBody, sessionNotificationText, turnEndPreview } from '@nexgile/app-ui/shared/session-notification'
import { RPC_CHANNELS, type Session, type SessionEvent } from '@nexgile/app-ui/shared/types'

export interface WindowlessNotificationsDeps {
  /** Whether a window shows this workspace: it sends the notifications itself. */
  hasWindow: (workspaceId: string) => boolean
  getSession: (sessionId: string) => Promise<Session | null>
  /** Takes the Markdown out of an answer. */
  plainText: (markdown: string) => string
  translate: (key: string, values?: Record<string, unknown>) => string
  /** Shows it, unless the user switched this type off. */
  show: (title: string, body: string, workspaceId: string, sessionId: string, kind: NotificationKind) => void
  onError: (error: unknown) => void
}

/** Wraps the session event sink: an event of a chat that no window shows may send a notification. */
export function withWindowlessNotifications(sink: EventSink, deps: WindowlessNotificationsDeps): EventSink {
  const notify = async (event: SessionEvent, workspaceId: string) => {
    const waits = needsInputBody(event, deps.translate)
    if (waits === null && event.type !== 'complete') return
    const session = await deps.getSession(event.sessionId)
    // The app's own helper chats are not the user's
    if (!session || session.hidden) return
    const kind = waits === null ? classifyTurnEnd(session.messages) : 'needsInput'
    const preview = waits ?? turnEndPreview(session.messages, kind, deps.plainText)
    const { title, body } = sessionNotificationText(session, preview, kind, deps.translate)
    deps.show(title, body, workspaceId, session.id, kind)
  }
  return (channel, target, ...args) => {
    sink(channel, target, ...args)
    if (channel !== RPC_CHANNELS.sessions.EVENT || target.to !== 'workspace' || deps.hasWindow(target.workspaceId)) return
    notify(args[0] as SessionEvent, target.workspaceId).catch(deps.onError)
  }
}
