/**
 * Messages whose sending failed with the connection (#1113), or got no answer in time. One that never left goes back into the message box at once.
 * One that was under way may have arrived: only the chat as the server has it tells, after the reconnect. Until then it
 * is remembered here, because that chat takes the place of the one on the screen, and the message was gone with it.
 */
import type { MessageReplyRef } from '@nexgile/shared/sessions/reply-to'
import type { FileAttachment, Message } from '../../shared/types'

export interface FailedSend {
  /** The message in the chat on the screen */
  messageId: string
  /** What was sent, with the context the app added */
  content: string
  /** What the person typed */
  text: string
  attachments?: FileAttachment[]
  replyTo?: MessageReplyRef
}

/** Those of a chat's failed sends that the server does not have (`before`: the chat on the screen, `server`: its own). */
export function undelivered(failed: readonly FailedSend[], before: readonly Message[], server: readonly Message[]): FailedSend[] {
  const known = new Set(before.map(m => m.id))
  // Messages the screen has not seen yet: a failed send that did arrive is one of them, each for one send
  const arrived = server.filter(m => m.role === 'user' && !known.has(m.id)).map(m => m.content)
  const has = new Set(server.map(m => m.id))
  return failed.filter((send) => {
    if (has.has(send.messageId)) return false
    const at = arrived.indexOf(send.content)
    if (at === -1) return true
    arrived.splice(at, 1)
    return false
  })
}
