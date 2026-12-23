/** SGN-6: queues the work that follows a new version, a withdrawal or an answer of a place (job.ts), in the transaction that made it. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const SHARED_REQUIREMENT_JOB = 'specs.shared_requirement.follow'

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('places of a shared requirement are followed by a job of the transaction that changed them only')
    },
  }),
)

export async function enqueueFollowUp(tx: OrgTx, sharedId: string, now: number): Promise<void> {
  await IN_TX.enqueue({ kind: SHARED_REQUIREMENT_JOB, payload: { sharedId }, dedupeKey: `specs-shared:${sharedId}:${now}`, runAt: new Date(now) }, tx)
}

/** The places of these sources have an older version than the last one: a text that waited as a suggestion while the next version came. */
export async function enqueueIfBehind(tx: OrgTx, sourceIds: readonly string[], now: number): Promise<void> {
  const rows = await tx.named('specs.shared.behind')<{ id: string }>`
    select distinct q.id from requirement_source_shared s join shared_requirements q on q.org_id = s.org_id and q.id = s.shared_id
    where s.org_id = ${tx.orgId} and s.source_id = any(${`{${sourceIds.join(',')}}`}::uuid[]) and (s.version < q.version or q.withdrawn_at is not null)`
  for (const { id } of rows) await enqueueFollowUp(tx, id, now)
}
