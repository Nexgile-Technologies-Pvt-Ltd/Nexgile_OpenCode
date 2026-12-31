/**
 * The rows of the machines of threads (MCH-1, migration 0608): what `workspaces` does not say about one (`thread_machines`),
 * and the copies of a workspace's disk that their disks are made from (`workspace_copies`). Times come from the module's
 * clock, as in the other runner tables.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { ThreadMachineProblem } from '@nexgile/platform-client'

export interface ThreadMachineRow {
  workspaceId: string
  orgId: string
  parentId: string
  threadId: string
  startedBy: string | null
  copyId: string | null
  problem: ThreadMachineProblem | null
  createdAt: Date
  beganAt: Date | null
  diskAt: Date | null
  readyAt: Date | null
  overAt: Date | null
  deleteAt: Date | null
  keptAt: Date | null
  goneAt: Date | null
}

export type CopyState = 'waiting' | 'taking' | 'ready' | 'failed' | 'deleting'

export interface CopyRow {
  id: string
  orgId: string
  workspaceId: string
  state: CopyState
  copyRef: string | null
  worker: string | null
  leaseUntil: Date | null
  attempts: number
  retryAt: Date | null
  problem: ThreadMachineProblem | null
  heldMs: number | null
  createdAt: Date
  cutAt: Date | null
  readyAt: Date | null
}

const MACHINE = (tx: Tx) => tx.fragment`t.workspace_id as "workspaceId", t.org_id as "orgId", t.parent_id as "parentId", t.thread_id as "threadId", t.started_by as "startedBy",
  t.copy_id as "copyId", t.problem, t.created_at as "createdAt", t.began_at as "beganAt", t.disk_at as "diskAt", t.ready_at as "readyAt", t.over_at as "overAt",
  t.delete_at as "deleteAt", t.kept_at as "keptAt", t.gone_at as "goneAt"`

const COPY = (tx: Tx) => tx.fragment`c.id, c.org_id as "orgId", c.workspace_id as "workspaceId", c.state, c.copy_ref as "copyRef", c.worker, c.lease_until as "leaseUntil", c.attempts,
  c.retry_at as "retryAt", c.problem, c.held_ms as "heldMs", c.created_at as "createdAt", c.cut_at as "cutAt", c.ready_at as "readyAt"`

/** One at a time: everything that starts, keeps or ends machines of this workspace's threads. */
export async function lockThreadMachines(tx: OrgTx, parentId: string): Promise<void> {
  await tx.named('runners.threads_lock')`select pg_advisory_xact_lock(hashtextextended(${`thread-machines:${parentId}`}, 0))`
}

/** One at a time: which copy a disk is made from, and which one goes. Held for a moment only; no workspace's lock is taken under it. */
export async function lockCopies(tx: OrgTx, parentId: string): Promise<void> {
  await tx.named('runners.thread_copies_lock')`select pg_advisory_xact_lock(hashtextextended(${`thread-copies:${parentId}`}, 0))`
}

// ---- machines ----

export async function insertThreadMachine(tx: OrgTx, m: { workspaceId: string; parentId: string; threadId: string; startedBy: string | null; at: Date }): Promise<void> {
  await tx.named('runners.thread_insert')`
    insert into thread_machines (workspace_id, org_id, parent_id, thread_id, started_by, created_at)
    values (${m.workspaceId}, ${tx.orgId}, ${m.parentId}, ${m.threadId}, ${m.startedBy}, ${m.at})`
}

/** The machine by the id of its row in `workspaces`. */
export async function threadMachine(tx: OrgTx, workspaceId: string): Promise<ThreadMachineRow | null> {
  const [row] = await tx.named('runners.thread_get')<ThreadMachineRow>`select ${MACHINE(tx)} from thread_machines t where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId}`
  return row ?? null
}

/** The machine that a thread has now. */
export async function machineOfThread(tx: OrgTx, parentId: string, threadId: string): Promise<ThreadMachineRow | null> {
  const [row] = await tx.named('runners.thread_of')<ThreadMachineRow>`
    select ${MACHINE(tx)} from thread_machines t where t.org_id = ${tx.orgId} and t.parent_id = ${parentId} and t.thread_id = ${threadId} and t.gone_at is null`
  return row ?? null
}

/** The machines of a workspace's threads of which something is left, oldest first. */
export async function machinesOf(tx: OrgTx, parentId: string): Promise<ThreadMachineRow[]> {
  return tx.named('runners.threads_of')<ThreadMachineRow>`
    select ${MACHINE(tx)} from thread_machines t where t.org_id = ${tx.orgId} and t.parent_id = ${parentId} and t.gone_at is null order by t.created_at, t.workspace_id`
}

/** Changes what is named, and nothing else. */
export async function setThreadMachine(
  tx: OrgTx,
  workspaceId: string,
  c: Partial<Pick<ThreadMachineRow, 'copyId' | 'problem' | 'beganAt' | 'diskAt' | 'readyAt' | 'overAt' | 'deleteAt' | 'keptAt' | 'goneAt'>> & { keptBy?: string | null },
): Promise<void> {
  const has = (key: keyof typeof c) => Object.prototype.hasOwnProperty.call(c, key)
  await tx.named('runners.thread_set')`
    update thread_machines set
      copy_id = case when ${has('copyId')} then ${c.copyId ?? null}::uuid else copy_id end,
      problem = case when ${has('problem')} then ${c.problem ?? null} else problem end,
      began_at = case when ${has('beganAt')} then ${c.beganAt ?? null}::timestamptz else began_at end,
      disk_at = case when ${has('diskAt')} then ${c.diskAt ?? null}::timestamptz else disk_at end,
      ready_at = case when ${has('readyAt')} then ${c.readyAt ?? null}::timestamptz else ready_at end,
      over_at = case when ${has('overAt')} then ${c.overAt ?? null}::timestamptz else over_at end,
      delete_at = case when ${has('deleteAt')} then ${c.deleteAt ?? null}::timestamptz else delete_at end,
      kept_at = case when ${has('keptAt')} then ${c.keptAt ?? null}::timestamptz else kept_at end,
      kept_by = case when ${has('keptAt')} then ${c.keptBy ?? null}::uuid else kept_by end,
      gone_at = case when ${has('goneAt')} then ${c.goneAt ?? null}::timestamptz else gone_at end
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId}`
}

// ---- copies ----

export async function copyRow(tx: OrgTx, id: string): Promise<CopyRow | null> {
  const [row] = await tx.named('runners.thread_copy')<CopyRow>`select ${COPY(tx)} from workspace_copies c where c.org_id = ${tx.orgId} and c.id = ${id}`
  return row ?? null
}

/** The newest copy of the workspace that is not taken yet: whoever asks now finds everything in it that is on the disk now. */
export async function openCopy(tx: OrgTx, parentId: string): Promise<CopyRow | null> {
  const [row] = await tx.named('runners.thread_copy_open')<CopyRow>`
    select ${COPY(tx)} from workspace_copies c
    where c.org_id = ${tx.orgId} and c.workspace_id = ${parentId} and c.state in ('waiting', 'taking') and c.cut_at is null
    order by c.created_at desc, c.id desc limit 1`
  return row ?? null
}

export async function insertCopy(tx: OrgTx, parentId: string, at: Date): Promise<CopyRow> {
  const id = Bun.randomUUIDv7()
  await tx.named('runners.thread_copy_insert')`insert into workspace_copies (id, org_id, workspace_id, state, created_at) values (${id}, ${tx.orgId}, ${parentId}, 'waiting', ${at})`
  return (await copyRow(tx, id))!
}

/** Whether another copy of the workspace is being taken now by somebody who is still there. */
export async function otherCopyRuns(tx: OrgTx, copy: Pick<CopyRow, 'id' | 'workspaceId'>, at: Date): Promise<boolean> {
  const rows = await tx.named('runners.thread_copy_others')`
    select 1 from workspace_copies where org_id = ${tx.orgId} and workspace_id = ${copy.workspaceId} and id <> ${copy.id} and state = 'taking' and lease_until > ${at} limit 1`
  return rows.length > 0
}

export async function claimCopy(tx: OrgTx, id: string, c: { worker: string; copyRef: string; leaseUntil: Date }): Promise<void> {
  await tx.named('runners.thread_copy_claim')`
    update workspace_copies set state = 'taking', worker = ${c.worker}, lease_until = ${c.leaseUntil}, copy_ref = ${c.copyRef}, cut_at = null, retry_at = null
    where org_id = ${tx.orgId} and id = ${id}`
}

/** Whether the worker still has the copy; its time is prolonged. */
export async function holdCopy(tx: OrgTx, id: string, worker: string, leaseUntil: Date, cutAt: Date | null = null): Promise<boolean> {
  const rows = await tx.named('runners.thread_copy_hold')`
    update workspace_copies set lease_until = ${leaseUntil}, cut_at = coalesce(${cutAt}::timestamptz, cut_at)
    where org_id = ${tx.orgId} and id = ${id} and state = 'taking' and worker = ${worker} returning id`
  return rows.length > 0
}

/** What a worker leaves behind when it is done with the copy. False: somebody else has it by now. */
export async function finishCopy(
  tx: OrgTx,
  id: string,
  worker: string,
  end: { state: 'ready'; at: Date; heldMs: number } | { state: 'waiting'; retryAt: Date; attempts: number; problem: ThreadMachineProblem | null } | { state: 'failed'; problem: ThreadMachineProblem; attempts: number },
): Promise<boolean> {
  const rows = await tx.named('runners.thread_copy_finish')`
    update workspace_copies set state = ${end.state}, worker = null, lease_until = null,
      ready_at = ${end.state === 'ready' ? end.at : null}, held_ms = ${end.state === 'ready' ? end.heldMs : null},
      retry_at = ${end.state === 'waiting' ? end.retryAt : null}, problem = ${end.state === 'ready' ? null : end.problem},
      attempts = ${end.state === 'ready' ? tx.fragment`attempts` : end.attempts},
      cut_at = case when ${end.state === 'ready'} then cut_at end
    where org_id = ${tx.orgId} and id = ${id} and state = 'taking' and worker = ${worker} returning id`
  return rows.length > 0
}

/** The machines that wait for a disk from this copy. */
export async function waitingForCopy(tx: OrgTx, copyId: string): Promise<string[]> {
  const rows = await tx.named('runners.thread_copy_waiting')<{ id: string }>`
    select t.workspace_id as id from thread_machines t join workspaces w on w.id = t.workspace_id
    where t.org_id = ${tx.orgId} and t.copy_id = ${copyId} and t.gone_at is null and t.disk_at is null and w.desired_state = 'running'`
  return rows.map((r) => r.id)
}

/**
 * Whether a machine still needs the copy: its disk is not made yet, or it lies on the copy (`volume_deleted`: as long as
 * there is a disk; `started`: until the machine ran once, when the host has moved everything).
 */
export async function copyIsNeeded(tx: OrgTx, copyId: string, until: 'volume_deleted' | 'started'): Promise<boolean> {
  const rows = await tx.named('runners.thread_copy_needed')`
    select 1 from thread_machines t join workspaces w on w.id = t.workspace_id
    where t.org_id = ${tx.orgId} and t.copy_id = ${copyId} and t.gone_at is null and (
      (t.disk_at is null and w.desired_state = 'running') or (t.disk_at is not null and (${until === 'volume_deleted'} or t.ready_at is null)))
    limit 1`
  return rows.length > 0
}

export async function setCopyState(tx: OrgTx, id: string, state: 'deleting'): Promise<void> {
  await tx.named('runners.thread_copy_state')`update workspace_copies set state = ${state}, worker = null, lease_until = null, retry_at = null where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteCopyRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('runners.thread_copy_delete')`delete from workspace_copies where org_id = ${tx.orgId} and id = ${id} and state = 'deleting'`
}
