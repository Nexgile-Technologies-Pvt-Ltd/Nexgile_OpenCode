/**
 * **Pause all automations** (the organisation's page Automations) holds for the agents that look into alarms (AUT-6) too: nothing begins until somebody resumes
 * (`readOrgPause` in begin.ts), and what goes on at that moment stops here. A thread that a person asked for, to prepare a repair, is theirs and goes on.
 */
import type { OrgTx } from '@nexgile/db'
import { stopAtDoor } from '../cowork/threads/service.ts'
import { readThreadRow } from '../cowork/threads/store.ts'

/** How many threads were stopped. The incidents hear of it as of every end of a thread (follow.ts). */
export async function stopIncidentThreads(tx: OrgTx, userId: string): Promise<number> {
  const rows = await tx.named('incidents.threads_at_work')<{ id: string }>`
    select t.id from incidents i join cowork_threads t on t.org_id = i.org_id and (t.id = i.thread_id or (t.id = i.repair_thread_id and i.repair_by is null))
    where i.org_id = ${tx.orgId} and t.state not in ('finished', 'failed', 'stopped') order by t.id`
  for (const { id } of rows) {
    const thread = await readThreadRow(tx, id, { lock: true })
    if (thread) await stopAtDoor(tx, thread, { userId }, 'Somebody paused all automations.')
  }
  return rows.length
}
