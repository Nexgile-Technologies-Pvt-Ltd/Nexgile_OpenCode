/**
 * Which chats get the tools `computer_*` (CLI-7): those whose person lets the cloud use folders of a computer of theirs, as far as the host knew when the turn
 * began (`sessions/session-manager/computers.ts` in server-core). Apart from the words, because the tool lists of both backends ask.
 */
const chats = new Set<string>()

/** True when the chat gets another list of tools by it. */
export function offerComputers(sessionId: string, isOffered: boolean): boolean {
  if (chats.has(sessionId) === isOffered) return false
  if (isOffered) chats.add(sessionId)
  else chats.delete(sessionId)
  return true
}

export function areComputersOffered(sessionId: string | undefined): boolean {
  return sessionId !== undefined && chats.has(sessionId)
}
