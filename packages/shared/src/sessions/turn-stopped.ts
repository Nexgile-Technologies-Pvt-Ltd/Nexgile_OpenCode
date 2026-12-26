/** The last line of a chat whose turn a person stopped. Browser-safe. */
export const RESPONSE_INTERRUPTED = 'Response interrupted'

/**
 * Whether a chat ends with a turn that a person stopped and nothing came after it. What the agent wrote before the Stop
 * stays in the chat as an ordinary answer, so neither the last answer nor the number of messages tells it.
 */
export function endsStopped(messages: readonly { role?: string; type?: string; content?: unknown }[]): boolean {
  const last = messages[messages.length - 1]
  return !!last && (last.role ?? last.type) === 'info' && last.content === RESPONSE_INTERRUPTED
}
