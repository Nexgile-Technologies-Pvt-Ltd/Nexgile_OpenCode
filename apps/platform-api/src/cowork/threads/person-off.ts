/**
 * The account of somebody is switched off or suspended: no door starts anything for them from then on (`memberNow`, `placeFor`), and this ends what works for
 * them already. It is a job in each of their organisations, because an operator's command runs beside the service.
 */
import { createJobQueue, type Db } from '@nexgile/db'

export const PERSON_OFF_JOB = 'cowork_threads.person_off'

/** After the commit that switched them off. Should it be lost, a thread still stops with its next news (sync.ts). */
export async function endThreadsOfPerson(db: Db, userId: string): Promise<void> {
  const places = await db.withUser(
    userId,
    (tx) => tx.named('cowork.threads.orgs_of_person')<{ orgId: string }>`select org_id as "orgId" from memberships where user_id = ${userId}`,
    { name: 'cowork.threads.orgs_of_person' },
  )
  const queue = createJobQueue(db)
  for (const { orgId } of places) await queue.enqueue({ kind: PERSON_OFF_JOB, orgId, payload: { userId } })
}
