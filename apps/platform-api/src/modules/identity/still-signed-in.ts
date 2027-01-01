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
