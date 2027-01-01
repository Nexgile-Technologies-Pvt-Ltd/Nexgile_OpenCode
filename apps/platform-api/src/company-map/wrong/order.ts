/** DRF-5 (#2450): who may say that an answer is wrong, in whose name the agent looks, and how that is ordered (work.ts does it). */
import type { OrgTx } from '@nexgile/db'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { isOpen, openSources } from '../access.ts'
import type { Asker } from '../quality/known.ts'
import type { WrongEnv } from './env.ts'
import * as store from './store.ts'

export const LOOK_JOB = 'company_map.wrong_look'

export const enqueue = (env: Pick<WrongEnv, 'queue'>, tx: OrgTx, wrongId: string, at: Date, to = at) =>
  env.queue.enqueue({ kind: LOOK_JOB, orgId: tx.orgId, payload: { wrongId }, runAt: to, dedupeKey: `${LOOK_JOB}:${wrongId}:${to.getTime()}` }, tx)

/** Whoever may ask, and sees the map. */
export const maySay = (standing: Standing | null): standing is Standing => standing !== null && memberAllows(standing, 'company_map.read') && memberAllows(standing, 'data.ask')

/**
 * In whose name the agent looks: the newest one who wrote a number and may still ask all of its sources, or else the newest one at all. With their rights, their limits and out of their money. Null:
 * nobody who said it may ask any more.
 */
export async function lookerOf(tx: OrgTx, { id, needs }: Pick<store.WrongRow, 'id' | 'needs'>): Promise<{ voice: store.SaidRow; asker: Asker } | null> {
  const voices = await store.saidOf(tx, [id], 100)
  for (const voice of [...voices.filter(({ right }) => right !== null), ...voices.filter(({ right }) => right === null)]) {
    const standing = await standingIn(tx, voice.person.id)
    if (!maySay(standing) || !isOpen(await openSources(tx, { userId: voice.person.id, standing }), needs)) continue
    return { voice, asker: { orgId: tx.orgId, userId: voice.person.id, manages: memberAllows(standing, 'data.manage'), isProgram: true } }
  }
  return null
}
