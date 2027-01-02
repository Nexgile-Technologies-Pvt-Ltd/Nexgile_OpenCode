/**
 * Whether work goes on in a workspace that would break off in the middle when it stops: an answer, a thread, a task. The web
 * app asks before it stops such a workspace (`workspaces.stop` with `unlessAtWork`). Its runner says so every half minute and
 * at each change (`apps/cloud-runner/src/activity.ts`). Somebody who only reads in it, an open terminal or a program that
 * runs do not count: nothing of theirs breaks off that the next start does not bring back or a person began by hand.
 */
import type { OrgTx } from '@nexgile/db'
import { HEARTBEAT_STALE_MS } from './heartbeat.ts'

const AT_WORK = ['session_processing', 'thread_working', 'coordinator_turn', 'spec_tasks', 'workflow_run']

/** A runner that said nothing for `HEARTBEAT_STALE_MS` is gone or hangs: its last word is no reason to ask. */
export async function isAtWork(tx: OrgTx, workspaceId: string, now: Date): Promise<boolean> {
  const [row] = await tx.named('runners.at_work')<{ isAtWork: boolean }>`
    select exists (
      select 1 from runner_instances i
        join runner_heartbeats h on h.org_id = i.org_id and h.runner_instance_id = i.id
      where i.org_id = ${tx.orgId} and i.workspace_id = ${workspaceId} and i.stopped_at is null
        and h.busy and h.busy_reasons && ${AT_WORK}::text[]
        and h.at > ${new Date(now.getTime() - HEARTBEAT_STALE_MS)}::timestamptz
    ) as "isAtWork"`
  return row?.isAtWork === true
}
