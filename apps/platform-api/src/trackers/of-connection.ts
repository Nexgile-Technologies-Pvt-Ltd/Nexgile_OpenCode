/**
 * JSY-1.1 (#1087): what a connection's pause, resume, repair and removal do to the projects that are read through it, in the
 * transaction of that change (knowledge/connections/service.ts). A run that is open ends at once.
 */
import type { OrgTx } from '@nexgile/db'
import { enqueueRemoval } from './queue.ts'
import { sendSoon } from './send/queue.ts'
import { letSend, setSending } from './send/store.ts'
import { stopRuns } from './store.ts'

/** The projects of a connection, locked, with how many tickets each has here. */
async function lockOf(tx: OrgTx, connectionId: string): Promise<Array<{ id: string; tickets: number }>> {
  await tx.named('trackers.of_connection_lock')`select 1 from tracker_projects where org_id = ${tx.orgId} and connection_id = ${connectionId} order by id for no key update`
  return tx.named('trackers.of_connection')<{ id: string; tickets: number }>`
    select p.id, (select count(*) from tracker_items i where i.org_id = p.org_id and i.tracker_id = p.id)::int as tickets
    from tracker_projects p where p.org_id = ${tx.orgId} and p.connection_id = ${connectionId} order by p.id`
}

export async function pauseTrackersOf(tx: OrgTx, connectionId: string, now: Date): Promise<number> {
  const trackers = await lockOf(tx, connectionId)
  await tx.named('trackers.connection_paused')`
    update tracker_projects set state = 'connection_paused', next_read_at = null, updated_at = ${now} where org_id = ${tx.orgId} and connection_id = ${connectionId} and state = 'active'`
  await stopRuns(tx, trackers.map((t) => t.id), now)
  return trackers.length
}

/** The projects that the pause stopped are due at once; one a person paused stays paused. */
export async function resumeTrackersOf(tx: OrgTx, connectionId: string, now: Date): Promise<number> {
  const trackers = await lockOf(tx, connectionId)
  await tx.named('trackers.connection_resumed')`
    update tracker_projects set state = 'active', next_read_at = ${now}, updated_at = ${now} where org_id = ${tx.orgId} and connection_id = ${connectionId} and state = 'connection_paused'`
  return trackers.length
}

/** LST: the connection did not work and does again: each project is read now, and what is to be told its tickets goes too. */
export async function goOnWithTrackersOf(tx: OrgTx, connectionId: string, now: Date): Promise<void> {
  const trackers = await tx.named('trackers.connection_goes_on')<{ id: string }>`
    update tracker_projects set next_read_at = least(next_read_at, ${now}) where org_id = ${tx.orgId} and connection_id = ${connectionId} and state = 'active' and next_read_at is not null returning id`
  for (const { id } of trackers) {
    await letSend(tx, id)
    await sendSoon(tx, id)
  }
}

/** The connection goes: the copies stay as they are, or a job takes them away. */
export async function letTrackersGo(tx: OrgTx, connectionId: string, copies: 'keep' | 'delete', now: Date): Promise<{ projects: number; tickets: number }> {
  const trackers = await lockOf(tx, connectionId)
  await tx.named('trackers.let_go')`
    update tracker_projects set state = ${copies === 'keep' ? 'disconnected' : 'removing'}, connection_id = null, next_read_at = null, updated_at = ${now} where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  await stopRuns(tx, trackers.map((t) => t.id), now)
  for (const { id } of trackers) await setSending(tx, id, false)
  if (copies === 'delete') for (const { id } of trackers) await enqueueRemoval(tx, id, 1)
  return { projects: trackers.length, tickets: trackers.reduce((n, t) => n + t.tickets, 0) }
}
