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
