/**
 * AUT-6: what one session has less, or may read more, than the others of its workspace. A thread that somebody outside starts, or that an
 * alarm starts at night, gets only the secrets that were named for it, and may run the commands that somebody said only read.
 *
 * - `secrets`: the names of the workspace's secrets that its commands get. All others are not in the environment of its agent's process,
 *   so nothing that the agent reads can talk it into printing them. Absent: all, as for every session.
 * - `readCommands`: the beginnings of commands that the mode `safe` runs besides its own list. They go through the same check: one simple
 *   command, or a pipe of commands that only read; no redirect, no substitution.
 *
 * - `asksNobody`: what its mode does not run by itself is refused at once instead of asking a person. An alarm at night waits for nobody.
 *
 * A session that another one starts has the limits of that one. They hold until the app stops; whoever attaches the thread again sets them
 * again before its agent starts.
 *
 * No imports: the environment of an agent's process is built with this file.
 */
export interface SessionLimits {
  secrets?: readonly string[]
  readCommands?: readonly string[]
  asksNobody?: boolean
}

const limits = new Map<string, SessionLimits>()

export function setSessionLimits(sessionId: string, given: SessionLimits | undefined): void {
  if (given && (given.secrets || given.readCommands?.length || given.asksNobody)) limits.set(sessionId, given)
  else limits.delete(sessionId)
}

/** A session that this one starts. */
export function inheritSessionLimits(from: string | undefined, sessionId: string): void {
  const given = from === undefined ? undefined : limits.get(from)
  if (given) limits.set(sessionId, given)
}

/** Whether its commands may have this secret. */
export function mayHaveSecret(sessionId: string | undefined, name: string): boolean {
  const names = sessionId === undefined ? undefined : limits.get(sessionId)?.secrets
  return names === undefined || names.includes(name)
}

export const readCommandsOf = (sessionId: string | undefined): readonly string[] | undefined => (sessionId === undefined ? undefined : limits.get(sessionId)?.readCommands)

export const asksNobody = (sessionId: string | undefined): boolean => sessionId !== undefined && limits.get(sessionId)?.asksNobody === true
