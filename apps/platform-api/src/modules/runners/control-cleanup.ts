/**
 * The daily clean-up of the runner control channel (PLT-15; job `runner.control_cleanup`, jobs.ts), across
 * organisations with the system task `retention.sweep` (SYSTEM_DB_USES.md), in batches of their own transactions:
 * - `runner_events` received more than 30 days ago (sinks that come later backfill from the 30 days that are kept);
 * - `runner_credentials` that expired, or were revoked, more than a day ago (a token that old is refused either way;
 *   once its row is gone it is `token_invalid`);
 * - `runner_deliveries` older than 30 days;
 * - `runner_watches` of workspaces that were deleted (the rows of a stopped workspace stay: they wake it);
 * - the keys and certificates of customers' machines (MCH-9) that ended more than 30 days ago: what they did is in the audit log.
 * - the list of all work (CLI-8): its rows of deleted workspaces, and the last words of chats that nobody went on with for 30 days.
 * `runner_heartbeats` keeps one row per instance and goes with the workspace (OPS-07).
 */
import type { Db } from '@nexgile/db'
import { sweepAllWork } from '../../cowork/all-work/store.ts'
import { sweepTalkDays } from '../../cowork/talk/minutes.ts'

export const RUNNER_EVENT_RETENTION_DAYS = 30
/** How long a refused credential row is kept after it expired or was revoked. */
export const CREDENTIAL_KEEP_DAYS = 1
export const CLEANUP_BATCH_ROWS = 5000
export const CONTROL_CLEANUP_JOB = 'runner.control_cleanup'
const DAY_MS = 86_400_000

export interface RunnerControlCleanup {
  events: number
  credentials: number
  deliveries: number
  watches: number
  machines: number
  work: number
  talks: number
}

export async function cleanupRunnerControl(db: Db, now: Date, batchRows = CLEANUP_BATCH_ROWS): Promise<RunnerControlCleanup> {
  const oldBefore = new Date(now.getTime() - RUNNER_EVENT_RETENTION_DAYS * DAY_MS)
  const refusedBefore = new Date(now.getTime() - CREDENTIAL_KEEP_DAYS * DAY_MS)
  async function batches(one: () => Promise<unknown[]>): Promise<number> {
    let total = 0
    for (;;) {
      const n = (await one()).length
      total += n
      if (n < batchRows) return total
    }
  }
  const events = await batches(() =>
    db.system(
      'retention.sweep',
      (tx) => tx.named('runners.events_cleanup')`
        delete from runner_events where (workspace_id, id) in (
          select workspace_id, id from runner_events where received_at < ${oldBefore} order by received_at limit ${batchRows})
        returning id`,
      { name: 'runners.events_cleanup' },
    ),
  )
  const credentials = await batches(() =>
    db.system(
      'retention.sweep',
      (tx) => tx.named('runners.credentials_cleanup')`
        delete from runner_credentials where id in (
          select id from runner_credentials where expires_at < ${refusedBefore} or revoked_at < ${refusedBefore} limit ${batchRows})
        returning id`,
      { name: 'runners.credentials_cleanup' },
    ),
  )
  const deliveries = await batches(() =>
    db.system(
      'retention.sweep',
      (tx) => tx.named('runners.deliveries_cleanup')`
        delete from runner_deliveries where (runner_instance_id, kind, version) in (
          select runner_instance_id, kind, version from runner_deliveries where delivered_at < ${oldBefore} limit ${batchRows})
        returning version`,
      { name: 'runners.deliveries_cleanup' },
    ),
  )
  const watches = await batches(() =>
    db.system(
      'retention.sweep',
      (tx) => tx.named('runners.watches_cleanup')`
        delete from runner_watches where ctid in (
          select w.ctid from runner_watches w
          left join workspaces ws on ws.org_id = w.org_id and ws.id = w.workspace_id
          where ws.id is null or ws.state = 'deleted' or ws.desired_state = 'deleted'
          limit ${batchRows})
        returning workspace_id`,
      { name: 'runners.watches_cleanup' },
    ),
  )
  const keys = await batches(() =>
    db.system(
      'retention.sweep',
      (tx) => tx.named('runners.machine_keys_cleanup')`
        delete from own_machine_keys where id in (select id from own_machine_keys where expires_at < ${oldBefore} limit ${batchRows}) returning id`,
      { name: 'runners.machine_keys_cleanup' },
    ),
  )
  const certificates = await batches(() =>
    db.system(
      'retention.sweep',
      (tx) => tx.named('runners.machine_certificates_cleanup')`
        delete from own_machine_certificates where id in (
          select id from own_machine_certificates where ended_at < ${oldBefore} or expires_at < ${oldBefore} limit ${batchRows})
        returning id`,
      { name: 'runners.machine_certificates_cleanup' },
    ),
  )
  return { events, credentials, deliveries, watches, machines: keys + certificates, work: await sweepAllWork(db, now), talks: await sweepTalkDays(db, now) }
}
