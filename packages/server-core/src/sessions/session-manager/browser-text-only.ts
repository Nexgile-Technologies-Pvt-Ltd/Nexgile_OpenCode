/**
 * Screens checked as text only (BRW-15). The first browser screenshot a session's model cannot see
 * (a custom endpoint's model with image input off) is kept from the model and saved for the person
 * (browser-screenshot-result.ts); the chat then says once, with the model's name, that screens are
 * checked as text only. The mark (`browserTextOnly`) is persisted and never cleared: a later switch
 * to a model that sees images keeps the notice that named the model that could not see, and a
 * reopened session says nothing more.
 */

import { generateMessageId } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'
import { translated } from './project-usage'
import { sessionLog } from './runtime'

/** The notice in English (also the fallback while the main process has no translations). */
export function browserTextOnlyNotice(model: string): string {
  return `Screens are checked as text only: ${model} cannot see pictures. Choose a profile with a model that sees images to have screens looked at.`
}

/** Say once that this session's screens are checked as text only. True when the notice was added now. */
export function noteBrowserTextOnly(this: SessionManager, managed: ManagedSession, model: string): boolean {
  if (managed.browserTextOnly) return false
  managed.browserTextOnly = { model }
  const text = translated('browser.textOnly.notice', browserTextOnlyNotice(model), { model })
  const notice: Message = {
    id: generateMessageId(),
    role: 'info',
    content: text,
    timestamp: this.monotonic(),
    infoLevel: 'info',
  }
  managed.messages.push(notice)
  this.persistSession(managed)
  this.sendEvent({ type: 'info', sessionId: managed.id, message: text, level: 'info', timestamp: notice.timestamp }, managed.workspace.id)
  sessionLog.info(`Session ${managed.id}: screens are checked as text only (${model} cannot see images)`)
  return true
}
