/** For what stays open after a request let somebody in, such as an event stream or the line of a document: whether the session that it was opened with is over. */
import type { Db } from '@nexgile/db'

/** The session of a `session_revoked` notification. */
export function revokedSession(payload: string): string | null {
  try {
    const { session_id: id } = JSON.parse(payload) as { session_id?: unknown }
    return typeof id === 'string' ? id : null
  } catch {
    return null
  }
}

/** Whether a session is neither signed out nor taken back. */
export async function isStillSignedIn(db: Pick<Db, 'withUser'>, userId: string, sessionId: string): Promise<boolean> {
  const rows = await db.withUser(userId, (tx) => tx.named('identity.still_signed_in')`select 1 from user_sessions where id = ${sessionId} and revoked_at is null`, { name: 'identity.still_signed_in' })
  return rows.length > 0
}

/** Nobody tells that a session ran into one of its two limits (session-expiry.ts), so what stays open asks so often. */
export const SESSIONS_LOOK_MS = 5 * 60_000

/** Which of these sessions are over: signed out, taken back, or past one of their limits. One question for all of them. */
export async function sessionsThatAreOver(db: Pick<Db, 'system'>, sessionIds: Iterable<string>, now = new Date()): Promise<Set<string>> {
  const over = new Set(sessionIds)
  if (over.size === 0) return over
  const rows = await db.system(
    'identity.lookup',
    (tx) => tx.sql<{ id: string }>`
      select id from user_sessions
      where id = any(${[...over]}::uuid[]) and revoked_at is null and idle_expires_at > ${now} and absolute_expires_at > ${now}`,
    { name: 'identity.sessions_still_open' },
  )
  for (const { id } of rows) over.delete(id)
  return over
}
