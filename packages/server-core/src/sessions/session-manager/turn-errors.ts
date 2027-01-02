/**
 * What went wrong in a turn, as it stands in the chat. It is kept with the chat and sent to whoever has the chat open, in one
 * step, so that the page that is opened anew says the same: with its buttons ("Update API key", "Try again"), and also when
 * nobody looked while it happened.
 */
import type { AgentError } from '@nexgile/shared/agent'
import { generateMessageId } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'

function keep(this: SessionManager, managed: ManagedSession, shown: Message): void {
  managed.messages.push(shown)
  // a chat that was deleted meanwhile is not written again
  if (this.sessions.get(managed.id) === managed) this.persistSession(managed)
}

/** An error without a kind: its words only. */
export function showError(this: SessionManager, managed: ManagedSession, error: string, rest: Pick<Message, 'errorCode'> = {}): void {
  const shown: Message = { id: generateMessageId(), role: 'error', content: error, timestamp: this.monotonic(), ...rest }
  keep.call(this, managed, shown)
  this.sendEvent({ type: 'error', sessionId: managed.id, error, timestamp: shown.timestamp }, managed.workspace.id)
}

/** An error of a known kind, with what a person can do about it. */
export function showTypedError(this: SessionManager, managed: ManagedSession, error: AgentError): void {
  const { code, title, message, actions, canRetry, details, originalError } = error
  const shown: Message = {
    id: generateMessageId(),
    role: 'error',
    content: [title, message].filter(Boolean).join(': ') || 'An error occurred',
    timestamp: this.monotonic(),
    errorCode: code,
    errorTitle: title,
    errorDetails: details,
    errorOriginal: originalError,
    errorCanRetry: canRetry,
    ...(actions?.length ? { errorActions: actions.map(({ key, label, action, url, sourceSlug }) => ({ key, label, action, url, sourceSlug })) } : {}),
  }
  keep.call(this, managed, shown)
  this.sendEvent({ type: 'typed_error', sessionId: managed.id, error: { code, title, message, actions, canRetry, details, originalError }, timestamp: shown.timestamp }, managed.workspace.id)
}

/** What the person should know about the turn that begins, such as a picture that the model does not get. */
export function showWarning(this: SessionManager, managed: ManagedSession, text: string): void {
  const notice: Message = { id: generateMessageId(), role: 'info', content: text, timestamp: this.monotonic(), infoLevel: 'warning' }
  keep.call(this, managed, notice)
  this.sendEvent({ type: 'info', sessionId: managed.id, message: text, level: 'warning', timestamp: notice.timestamp }, managed.workspace.id)
}
