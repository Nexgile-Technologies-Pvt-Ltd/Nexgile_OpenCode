import { isMaybeOwn, wasMaybeDone } from './errors'
import { sessionStore, type Membership } from './session'

/**
 * A change after which the person may not make it any more: they hand their organisation over, or delete it. When its answer gets lost, a second press hears
 * that they may not do this, or that there is nothing to do it with. Whether it was done is read off their own session instead: `isDone` looks at what they
 * are in now. Null: it was done, and its answer is lost.
 */
export async function orDoneAllTheSame<T>(change: Promise<T>, isDone: (memberships: readonly Membership[]) => boolean, session: Pick<typeof sessionStore, 'refresh' | 'snapshot'> = sessionStore): Promise<T | null> {
  try {
    return await change
  } catch (error) {
    if (!wasMaybeDone(error) && !isMaybeOwn(error)) throw error
    // while the line is down the session stays as it was, so the person hears that
    await session.refresh().catch(() => {})
    const memberships = session.snapshot().session?.memberships
    if (!memberships || !isDone(memberships)) throw error
    return null
  }
}
