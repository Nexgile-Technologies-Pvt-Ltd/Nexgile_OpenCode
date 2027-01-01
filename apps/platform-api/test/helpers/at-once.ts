import { expect } from 'bun:test'
import type { OrgsWorld } from './two-orgs.ts'

/**
 * For a test of two changes at once: comes back as soon as `answer` is there, or somebody waits for a lock in this database (as `answer` does
 * for the rows that the test's own transaction holds). After five seconds it says that neither happened.
 */
export async function answeredOrWaiting(w: OrgsWorld, answer: Promise<unknown>): Promise<'answered' | 'waiting'> {
  let isAnswered = false
  void answer.finally(() => (isAnswered = true)).catch(() => {})
  for (let i = 0; i < 200; i++) {
    if (isAnswered) return 'answered'
    const [row] = (await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
    if (row.n > 0) return 'waiting'
    await Bun.sleep(25)
  }
  throw new Error('neither an answer nor a wait for a lock within five seconds')
}

/**
 * What somebody does who writes a page at the same moment: `then` comes, in the transaction that has the page, while `mine` waits for it. Neither
 * of the two ends in a deadlock, and `mine` is done afterwards.
 */
export async function whileHeld<T>(w: OrgsWorld, documentId: string, mine: () => Promise<T>, then: (theirs: OrgsWorld['t']['admin']) => Promise<unknown>): Promise<T> {
  let sent: Promise<T> | undefined
  await w.t.admin.begin(async (theirs) => {
    await theirs`select 1 from spec_documents where id = ${documentId} for no key update`
    sent = mine()
    expect(await answeredOrWaiting(w, sent)).toBe('waiting')
    await theirs`set local lock_timeout = '2s'`
    await then(theirs as unknown as OrgsWorld['t']['admin'])
  })
  return sent!
}
