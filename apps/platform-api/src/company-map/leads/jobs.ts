/** ONE-5 (#2445): gives the orders to count where the systems of a thing do not say the same, with the look by the clock of the company map (../watch/jobs.ts), and does it. */
import type { OrgTx, Tx } from '@nexgile/db'
import { unlessHalted } from '../../authz/halted.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { WatchEnv } from '../watch/env.ts'
import { countFields } from './count.ts'
import { fieldsDue, takeFields } from './store.ts'

export const FIELDS_JOB = 'company_map.count_fields'
const IN_A_LOOK = 200
/** An order that nobody has finished by then is given once more. */
const COUNTED_WITHIN_MS = 60 * 60_000

/** Each thing to one program. `dueOf`: only of organisations that have a map and its switch on. */
export async function orderFields(env: WatchEnv, dueOf: <T>(read: (tx: Tx, orgIds: readonly string[]) => Promise<T[]>) => Promise<T[]>): Promise<number> {
  const at = new Date(env.now())
  let ordered = 0
  for (const { orgId, id } of await dueOf((tx, orgIds) => fieldsDue(tx, orgIds, { at, most: IN_A_LOOK }))) {
    if (await env.db.withOrg(orgId, (tx) => orderThing(env, tx, id, at), { name: 'company_map.take_fields' })) ordered++
  }
  return ordered
}
/** False: it is not its time, or another program has the order. */
export async function orderThing({ queue }: Pick<WatchEnv, 'queue'>, tx: OrgTx, id: string, at: Date): Promise<boolean> {
  if (!(await takeFields(tx, id, at, new Date(at.getTime() + COUNTED_WITHIN_MS)))) return false
  await queue.enqueue({ kind: FIELDS_JOB, orgId: tx.orgId, payload: { id }, dedupeKey: `${FIELDS_JOB}:${tx.orgId}:${id}:${at.getTime()}` }, tx)
  return true
}

export function registerFieldJobs(registry: JobRegistry, envOf: () => WatchEnv): void {
  if (registry.has(FIELDS_JOB)) return
  registry.register(FIELDS_JOB, {
    samplePayload: { id: 'customer' },
    maxAttempts: 3,
    // each one reads two or more databases of the organisation, and nobody waits for it
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 8)) },
    handler: unlessHalted(async ({ id }, ctx) => {
      const env = envOf()
      if (!ctx.orgId || typeof id !== 'string' || !env.isOn(ctx.orgId)) return
      const outcome = await countFields(env, ctx.orgId, id, ctx.signal)
      ctx.log.info('The fields of a thing of the company map were counted', { event: FIELDS_JOB, outcome })
    }),
  })
}
