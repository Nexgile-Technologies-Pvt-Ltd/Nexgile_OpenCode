import type { TransactionSQL } from 'bun'
import type { OrgsWorld } from './two-orgs.ts'

/** One look may meet a change that waits for another one for a millisecond, which a busy machine shows more often. */
const LOOKS = 3

/**
 * For a test of two changes at once: comes back as soon as `answer` is there, or somebody keeps waiting for a lock in this database (as `answer` does
 * for the rows that the test's own transaction holds). After five seconds it says that neither happened.
 */
export async function answeredOrWaiting(w: OrgsWorld, answer: Promise<unknown>): Promise<'answered' | 'waiting'> {
  let isAnswered = false
  void answer.finally(() => (isAnswered = true)).catch(() => {})
  let waited = new Map<string, number>()
  for (let i = 0; i < 200; i++) {
    if (isAnswered) return 'answered'
    const waiting = (await w.t.admin`select pid || ' ' || query_start as who from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as { who: string }[]
    waited = new Map(waiting.map(({ who }) => [who, (waited.get(who) ?? 0) + 1]))
    if ([...waited.values()].some((looks) => looks >= LOOKS)) return 'waiting'
    await Bun.sleep(25)
  }
  throw new Error('neither an answer nor a wait for a lock within five seconds')
}

/**
 * Two changes that meet. `first` takes in the test's own transaction what one of them has to begin with; the other one (`start`) has to wait for it;
 * and what the first one goes on to take (`next`) is free, so that nobody waits in a circle. Answers what the other one answered in the end.
 */
export async function oneAfterTheOther<T>(w: OrgsWorld, first: (tx: TransactionSQL) => Promise<unknown>, start: () => Promise<T>, next: (tx: TransactionSQL) => Promise<unknown>): Promise<T> {
  let answer: Promise<T> | undefined
  await w.t.admin.begin(async (tx) => {
    await tx`set local lock_timeout = '2s'`
    await first(tx)
    answer = start()
    if ((await answeredOrWaiting(w, answer)) === 'answered') throw new Error('the other change did not wait for this one')
    // before PostgreSQL looks for a circle (after a second) and ends one of the two: a change that begins again by itself would hide it
    await tx`set local lock_timeout = '700ms'`
    await next(tx)
  })
  return answer!
}

/**
 * What somebody does who writes a page at the same moment: `then` comes, in the transaction that has the page, while `mine` waits for it. Neither
 * of the two ends in a deadlock, and `mine` is done afterwards.
 */
export const whileHeld = <T>(w: OrgsWorld, documentId: string, mine: () => Promise<T>, then: (theirs: OrgsWorld['t']['admin']) => Promise<unknown>): Promise<T> =>
  oneAfterTheOther(
    w,
    (theirs) => theirs`select 1 from spec_documents where id = ${documentId} for no key update`,
    mine,
    (theirs) => then(theirs as unknown as OrgsWorld['t']['admin']),
  )
