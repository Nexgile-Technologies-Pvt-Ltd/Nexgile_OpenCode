import { after, DAY, isPast, type Clock } from '../../../packages/common/src/clock.ts'
import { newToken } from '../../../packages/common/src/ids.ts'
import type { Table } from '../../../packages/common/src/table.ts'

/** Somebody who signed in stays signed in for so long on this device. */
export const SESSION_DAYS = 21

export interface Session {
  /** The token in the cookie. */
  id: string
  accountId: string
  endsAt: string
}

export async function openSession(sessions: Table<Session>, clock: Clock, accountId: string): Promise<Session> {
  const session: Session = { id: newToken(), accountId, endsAt: after(clock, SESSION_DAYS * DAY) }
  await sessions.put(session)
  return session
}

export async function accountIdOf(sessions: Table<Session>, clock: Clock, token: string): Promise<string | null> {
  const session = await sessions.get(token)
  return session && !isPast(session.endsAt, clock) ? session.accountId : null
}

export async function endSessions(sessions: Table<Session>, accountId: string): Promise<void> {
  for (const session of await sessions.all({ accountId })) await sessions.remove(session.id)
}
