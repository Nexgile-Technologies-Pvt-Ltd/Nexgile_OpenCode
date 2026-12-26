/**
 * The windows that ask an agent to edit or add something (EditPopover) show a chat before there is one: it is made with
 * the first message. Until then the chat has this id, which no server knows.
 */
export const PENDING_SESSION_ID = 'pending'

/** The id to ask the server about, or undefined for a chat that is not made yet. */
export function storedSessionId(sessionId: string | undefined): string | undefined {
  return sessionId === PENDING_SESSION_ID ? undefined : sessionId
}
