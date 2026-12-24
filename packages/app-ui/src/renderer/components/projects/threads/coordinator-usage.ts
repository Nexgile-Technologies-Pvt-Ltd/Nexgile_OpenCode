/** A context usage, with the coordinator chat it was read from. */
export interface ReadUsage<Usage> {
  sessionId: string
  usage: Usage | undefined
}

/**
 * The usage to show for the coordinator's chat. Restart coordinator ends that chat, and the next one
 * begins with the next answer: until then there is none, and the old chat's usage is not its.
 */
export function usageOfSession<Usage>(read: ReadUsage<Usage> | null, sessionId: string | undefined): Usage | undefined {
  return read && read.sessionId === sessionId ? read.usage : undefined
}
