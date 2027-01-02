/**
 * What a desktop notification about a chat says: which type a finished turn gets, its title and
 * its text. The window of the chat's workspace sends it; with no window open the main process does
 * (`apps/electron/src/main/windowless-notifications.ts`). Both take the words from here.
 */
import type { NotificationKind } from '@nexgile/shared/config/notification-types'
import { startOf } from './start-of'
import type { SessionEvent } from './types'

type Translate = (key: string, values?: Record<string, unknown>) => string

interface TurnMessage {
  role: string
  isIntermediate?: boolean
}

/** Longest text of a notification. */
const MAX_BODY = 100

/** Roles that never decide the outcome (tool calls, progress lines, notices). */
const NEUTRAL_ROLES = new Set(['tool', 'status', 'info', 'warning'])

/**
 * Which desktop notification a finished turn gets: success, failure, or
 * "needs your input" when the turn ended on something waiting for the user
 * (a plan to accept, a sign-in to a source).
 */
export function classifyTurnEnd(messages: readonly TurnMessage[]): NotificationKind {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (NEUTRAL_ROLES.has(message.role)) continue
    if (message.role === 'assistant' && message.isIntermediate) continue
    if (message.role === 'error') return 'failure'
    if (message.role === 'plan' || message.role === 'auth-request') return 'needsInput'
    return 'success'
  }
  return 'success'
}

/**
 * The text of a finished turn's notification: the error of a failure, else the last answer or plan.
 * `plain` takes the Markdown out, so that the system shows clean text.
 */
export function turnEndPreview(
  messages: readonly (TurnMessage & { content?: string })[],
  kind: NotificationKind,
  plain: (markdown: string) => string,
): string | undefined {
  const last = messages.findLast(
    kind === 'failure'
      ? m => m.role === 'error'
      : m => (m.role === 'assistant' || m.role === 'plan' || m.role === 'auth-request') && !m.isIntermediate,
  )
  const start = last?.content && startOf(last.content, 200)
  return start ? startOf(plain(start), MAX_BODY) || undefined : undefined
}

/**
 * The text for an event that stops the agent until the user answers: a permission, a credential, a
 * form of an MCP server, a question. Empty when the event names nothing to say (the general text
 * stands then), `null` for every other event.
 */
export function needsInputBody(event: SessionEvent, t: Translate): string | null {
  switch (event.type) {
    case 'permission_request': {
      const { type, appName, toolName } = event.request
      return type === 'admin_approval'
        ? t('notifications.adminApprovalRequired', { app: appName || toolName })
        : t('notifications.permissionRequired', { tool: toolName })
    }
    case 'credential_request': {
      const source = event.request.sourceName || event.request.sourceSlug
      return source ? t('notifications.credentialRequired', { source }) : ''
    }
    case 'elicitation_request':
      return t('notifications.mcpInputRequired', { server: event.request.serverName })
    case 'user_question_request':
      return t('notifications.agentQuestion')
    default:
      return null
  }
}

const TITLE_KEYS: Record<NotificationKind, string> = {
  needsInput: 'notifications.titleNeedsInput',
  success: 'notifications.titleSuccess',
  failure: 'notifications.titleFailure',
}

const FALLBACK_BODY_KEYS: Record<NotificationKind, string> = {
  needsInput: 'notifications.bodyNeedsInput',
  success: 'notifications.bodySuccess',
  failure: 'notifications.bodyFailure',
}

/** The title names the type, then the chat: "Needs your input: Fix login". */
export function sessionNotificationText(
  session: { name?: string },
  preview: string | undefined,
  kind: NotificationKind,
  t: Translate,
): { title: string; body: string } {
  const title = t(TITLE_KEYS[kind], { title: session.name || t('session.defaultTitle') })
  const body = preview || t(FALLBACK_BODY_KEYS[kind])
  return { title, body: body.length > MAX_BODY ? startOf(body, MAX_BODY - 3) + '...' : body }
}
