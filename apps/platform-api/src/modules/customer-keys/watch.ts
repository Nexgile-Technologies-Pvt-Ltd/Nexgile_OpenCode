/**
 * Looks after the customers' keys (CTL-9). Once a minute each key that is in use is asked to open the organisation's newest data key, with a sign-in of its own, so
 * it is seen as soon as the customer takes away any of the rights it needs: the sign-in, the use of the key, or the key itself.
 *
 * It says no: asked once more twenty seconds later, because a cloud can be wrong for a moment, and then the organisation is locked. It does not answer: what is in
 * memory is used for ten minutes, and after that there is nothing to work with, so the organisation is locked too. It works again: the lock goes.
 */
import type { Db } from '@nexgile/db'
import type { OrgKeyring } from '../keys/crypto.ts'
import { ORG_KEY_ROTATED, OWN_KEY_STALE_MS } from '../keys/crypto.ts'
import { type CustomerKeyAt, CustomerKeyError } from './cloud.ts'
import type { HeldCustomerKeys } from './held.ts'
import { type LockEnv, lockOrg, startAgain, unlockIn } from './lock.ts'
import { openNewest } from './rewrap.ts'
import { customerKeyRow, keyPlaceIn, type KeyTrouble, orgsUnderOwnKey, saveAnswer, saveTrouble } from './store.ts'

export const WATCH_JOB = 'customer_keys.watch'
export const WATCH_EVERY_SECONDS = 60
/** So long after the first refusal it is asked again. */
export const AGAIN_MS = 20_000
/** So many keys are asked at the same moment. */
const AT_ONCE = 20

export interface WatchEnv extends LockEnv {
  db: Db
  keyring: OrgKeyring
  held: HeldCustomerKeys
}

/** `again`: it refused for the first time, and is to be asked once more in `AGAIN_MS`. */
export type Watched = 'works' | 'again' | 'waits' | 'locked' | 'gone'

export async function watchKey(env: WatchEnv, orgId: string): Promise<Watched> {
  const at = await env.db.withOrg(orgId, async (tx) => {
    const row = await customerKeyRow(tx)
    return row && row.state !== 'named' ? { row, place: (await keyPlaceIn(tx, row.id))! } : null
  }, { name: 'customer_keys.watch' })
  if (!at) return 'gone'
  const key = env.held.fresh(orgId, at.place.organization, at.place.settings)
  const failed = await asked(env, orgId, key)
  const now = new Date(env.now())
  const isSame = async (tx: Parameters<typeof customerKeyRow>[0]) => (await customerKeyRow(tx, true))?.id === at.row.id
  if (!failed) {
    const stopped = await env.db.withOrg(orgId, async (tx) => {
      if (!(await isSame(tx))) return null
      await saveAnswer(tx, now)
      return unlockIn(env, tx)
    }, { name: 'customer_keys.works' })
    if (stopped) await startAgain(env, orgId, stopped)
    return 'works'
  }
  const trouble: KeyTrouble = failed.isRefusal ? 'refused' : 'no_answer'
  const since = await env.db.withOrg(orgId, async (tx) => ((await isSame(tx)) ? saveTrouble(tx, trouble, failed.said, now) : null), { name: 'customer_keys.trouble' })
  if (!since) return 'gone'
  const waited = now.getTime() - since.getTime()
  if (trouble === 'refused' && at.row.trouble !== 'refused') {
    // whatever is in memory anywhere is asked for anew, and refused
    await env.db.notify(ORG_KEY_ROTATED, orgId)
    return 'again'
  }
  const isOver = trouble === 'refused' ? waited >= AGAIN_MS / 2 : now.getTime() - (at.row.answeredAt ?? since).getTime() >= OWN_KEY_STALE_MS
  if (!isOver) return trouble === 'refused' ? 'again' : 'waits'
  await lockOrg(env, orgId, trouble, since)
  return 'locked'
}

async function asked(env: WatchEnv, orgId: string, key: CustomerKeyAt): Promise<CustomerKeyError | null> {
  try {
    await openNewest(env.db, env.keyring, orgId, key)
    return null
  } catch (error) {
    if (error instanceof CustomerKeyError) return error
    throw error
  }
}

/** All of them; `again` for each that is to be asked once more. One that cannot be looked at now, such as while the database is busy, comes with the next minute. */
export async function watchAll(env: WatchEnv, again: (orgId: string) => Promise<unknown>, isOver: () => boolean = () => false): Promise<Record<Watched | 'failed', number>> {
  const counts: Record<Watched | 'failed', number> = { works: 0, again: 0, waits: 0, locked: 0, gone: 0, failed: 0 }
  const waiting = await env.db.system('customer_keys.watch', orgsUnderOwnKey, { name: 'customer_keys.all' })
  const look = async (): Promise<void> => {
    for (let orgId = waiting.shift(); orgId !== undefined && !isOver(); orgId = waiting.shift()) {
      try {
        const now = await watchKey(env, orgId)
        counts[now] += 1
        if (now === 'again') await again(orgId)
      } catch (err) {
        counts.failed += 1
        env.logger.error('The own key of an organisation could not be looked at', { event: 'customer_key_watch_failed', org_id: orgId, err })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, look))
  return counts
}
