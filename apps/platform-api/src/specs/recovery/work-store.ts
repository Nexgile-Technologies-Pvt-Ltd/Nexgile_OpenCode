/**
 * RPO-7.2: the rows of the work on a long recovery run: its jobs (`recovery_jobs`: one for each answer of the project's
 * agent that worked on an area, or looked for features to put together) and the documents its areas proposed
 * (`recovery_documents`: the run's common list). Ask the agent and the Specs tools read and write them too, so this file
 * imports nothing of either.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { RecoveryMerge, RecoveryPath, RecoveryRunState } from '@nexgile/platform-client'
import { utcDay } from '../agent-jobs/limits.ts'
import { titleKey } from '../work-items/extract.ts'

export const RECOVERY_WORK_JOB = 'specs.recovery.work'
/** Whoever works on a job moves its lease on this often, and it is over this long after the last time. */
export const LEASE_RENEW_MS = 30_000
export const LEASE_MS = 180_000

/** Jobs are added in the transaction of what they follow only, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('The work on a recovery run is enqueued in a transaction only')
    },
  }),
)

/** Has the work on a run looked at: at once (`why` names what happened, so that one thing asks for it once), or at `at`. */
export async function enqueueWork(tx: OrgTx, runId: string, why: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: RECOVERY_WORK_JOB, payload: { runId }, dedupeKey: `specs-recovery-work:${runId}:${why}`, ...(at ? { runAt: at } : {}) }, tx)
}

// ---- jobs ----

export type RecoveryJobKind = 'area' | 'merge'

export interface JobRow {
  id: string
  runId: string
  kind: RecoveryJobKind
  areaId: string | null
  chatId: string | null
  messageId: string
  state: 'running' | 'done' | 'failed' | 'canceled'
  /** The same try of its area goes on in the next answer. */
  goesOn: boolean
  began: boolean
  maxCostUsd: number
  costUsd: number | null
  leaseUntil: Date
  commitSha: string | null
  startedAt: Date
  finishedAt: Date | null
}

const JOB = (tx: OrgTx) => tx.fragment`
  id, run_id as "runId", kind, area_id as "areaId", chat_id as "chatId", message_id as "messageId", state, goes_on as "goesOn", began, max_cost_usd::float8 as "maxCostUsd", cost_usd::float8 as "costUsd",
  lease_until as "leaseUntil", commit_sha as "commitSha", started_at as "startedAt", finished_at as "finishedAt"`

export async function insertJob(tx: OrgTx, job: { id: string; projectId: string; runId: string; kind: RecoveryJobKind; areaId: string | null; chatId: string; messageId: string; maxCostUsd: number }, at: Date): Promise<void> {
  await tx.named('specs.recovery.job_insert')`
    insert into recovery_jobs (id, org_id, project_id, run_id, kind, area_id, chat_id, message_id, max_cost_usd, lease_until, started_at)
    values (${job.id}, ${tx.orgId}, ${job.projectId}, ${job.runId}, ${job.kind}, ${job.areaId}, ${job.chatId}, ${job.messageId}, ${job.maxCostUsd}, ${new Date(at.getTime() + LEASE_MS)}, ${at})`
}

/** The jobs of a run, the oldest first. */
export async function readJobs(tx: OrgTx, runId: string, opts: { id?: string; state?: JobRow['state']; areaId?: string; kind?: RecoveryJobKind } = {}): Promise<JobRow[]> {
  return tx.named('specs.recovery.jobs')<JobRow>`
    select ${JOB(tx)} from recovery_jobs
    where org_id = ${tx.orgId} and run_id = ${runId} and (${opts.state ?? null}::text is null or state = ${opts.state ?? null}) and (${opts.areaId ?? null}::uuid is null or area_id = ${opts.areaId ?? null}::uuid)
      and (${opts.kind ?? null}::text is null or kind = ${opts.kind ?? null}) and (${opts.id ?? null}::uuid is null or id = ${opts.id ?? null}::uuid)
    order by started_at, id`
}

export async function endJob(tx: OrgTx, id: string, end: { state: 'done' | 'failed' | 'canceled'; error: string | null; goesOn: boolean; costUsd: number; merges: RecoveryMerge[] | null }, at: Date): Promise<void> {
  await tx.named('specs.recovery.job_end')`
    update recovery_jobs set state = ${end.state}, error = ${end.error}, goes_on = ${end.goesOn}, cost_usd = ${end.costUsd}, merges = nullif((${{ v: end.merges }}::jsonb) -> 'v', 'null'::jsonb), finished_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** An answer never works this long: one that still counts as running was never settled, and holds no money of the day any more. */
const RESERVED_MS = 3_600_000

/** What the long runs of the organisation cost in the UTC day of `nowMs`: what ended that day, and the limits of what runs. */
export async function recoverySpendToday(tx: OrgTx, nowMs: number): Promise<{ spentUsd: number; reservedUsd: number }> {
  const { start, end } = utcDay(nowMs)
  const [row] = await tx.named('specs.recovery.spend_today')<{ spentUsd: number; reservedUsd: number }>`
    select
      coalesce((select sum(cost_usd) from recovery_jobs where org_id = ${tx.orgId} and finished_at >= ${start} and finished_at < ${end}), 0)::float8 as "spentUsd",
      coalesce((select sum(max_cost_usd) from recovery_jobs where org_id = ${tx.orgId} and state = 'running' and started_at > ${new Date(nowMs - RESERVED_MS)}), 0)::float8 as "reservedUsd"`
  return row!
}

/** One worker at a time decides what the runs of an organisation start, so that two never take the last dollar of a day. */
export async function lockOrgRecovery(tx: OrgTx): Promise<void> {
  await tx.named('specs.recovery.org_lock')`select pg_advisory_xact_lock(hashtext(${`recovery:${tx.orgId}`}))`
}

/** The merges that a run's last job proposed. */
export async function readMerges(tx: OrgTx, runId: string): Promise<RecoveryMerge[]> {
  const [row] = await tx.named('specs.recovery.merges')<{ merges: RecoveryMerge[] | null }>`
    select merges from recovery_jobs where org_id = ${tx.orgId} and run_id = ${runId} and kind = 'merge' and state = 'done' order by started_at desc limit 1`
  return row?.merges ?? []
}

/** The chat of each of these areas that is still there. */
export async function readAreaChats(tx: OrgTx, runId: string): Promise<Map<string, string>> {
  const rows = await tx.named('specs.recovery.area_chats')<{ areaId: string; chatId: string }>`
    select distinct on (j.area_id) j.area_id as "areaId", j.chat_id as "chatId"
    from recovery_jobs j join spec_agent_chats c on c.org_id = j.org_id and c.id = j.chat_id
    where j.org_id = ${tx.orgId} and j.run_id = ${runId} and j.area_id is not null and c.deleted_at is null
    order by j.area_id, j.started_at desc`
  return new Map(rows.map((r) => [r.areaId, r.chatId]))
}

// ---- the answer of a job ----

/** An answer of the project's agent that works on a long run: what it may read, use and propose follows from this. */
export interface RecoveryTurn {
  jobId: string
  kind: RecoveryJobKind
  runId: string
  runState: RecoveryRunState
  projectId: string
  /** The area it works on (`kind` area); null when the area is gone. */
  area: { id: string; name: string; repositoryId: string | null; repositoryName: string; paths: RecoveryPath[]; files: number } | null
}

/** The work that this answer is; null: any other answer. */
export async function recoveryTurnOf(tx: OrgTx, messageId: string): Promise<RecoveryTurn | null> {
  const [row] = await tx.named('specs.recovery.turn')<Omit<RecoveryTurn, 'area'> & { areaId: string | null; name: string; repositoryId: string | null; repositoryName: string; paths: RecoveryPath[]; files: number }>`
    select j.id as "jobId", j.kind, j.run_id as "runId", r.state as "runState", j.project_id as "projectId", a.id as "areaId", a.name, a.repository_id as "repositoryId", a.repository_name as "repositoryName", a.paths, a.files
    from recovery_jobs j join recovery_runs r on r.org_id = j.org_id and r.id = j.run_id left join recovery_areas a on a.org_id = j.org_id and a.id = j.area_id
    where j.org_id = ${tx.orgId} and j.message_id = ${messageId}`
  if (!row) return null
  const { areaId, name, repositoryId, repositoryName, paths, files, ...job } = row
  return { ...job, area: areaId === null ? null : { id: areaId, name, repositoryId, repositoryName, paths, files } }
}

/** Whoever works on the answer is still there; `began`: the agent took it, so from now on it may cost something. */
export async function renewLease(tx: OrgTx, messageId: string, at: Date, began: boolean): Promise<void> {
  await tx.named('specs.recovery.lease')`
    update recovery_jobs set lease_until = ${new Date(at.getTime() + LEASE_MS)}, began = began or ${began} where org_id = ${tx.orgId} and message_id = ${messageId} and state = 'running'`
}

/** An answer ended: when it worked on a run, the run is looked at now, not at its next minute. `commits`: what it read, by repository in lower case. */
export async function recoveryAnswerEnded(tx: OrgTx, turn: RecoveryTurn, messageId: string, commits?: ReadonlyMap<string, string>): Promise<void> {
  const commit = turn.area ? commits?.get(turn.area.repositoryName.toLowerCase()) : undefined
  if (commit) await tx.named('specs.recovery.job_commit')`update recovery_jobs set commit_sha = ${commit} where org_id = ${tx.orgId} and message_id = ${messageId}`
  await enqueueWork(tx, turn.runId, `ended:${messageId}`)
}

// ---- the common list ----

export type RecoveryDocumentKind = 'feature' | 'system_design'

export interface DocumentRow {
  areaId: string
  kind: RecoveryDocumentKind
  name: string
  title: string
  parent: string | null
  messageId: string
}

/** What the areas of a run proposed, in the order they did. */
export async function readDocuments(tx: OrgTx, runId: string): Promise<DocumentRow[]> {
  return tx.named('specs.recovery.documents')<DocumentRow>`
    select area_id as "areaId", kind, name, title, parent, message_id as "messageId" from recovery_documents where org_id = ${tx.orgId} and run_id = ${runId} order by created_at, id`
}

/**
 * Puts a document in the list of its run. A name, and a title among the documents of one kind, belongs to the area that
 * proposed it first: another area gets the row that is there (`taken`). The same area may propose its own again.
 */
export async function claimDocument(
  tx: OrgTx,
  doc: { runId: string; areaId: string; kind: RecoveryDocumentKind; name: string; title: string; parent: string | null; messageId: string; proposalId: string },
  at: Date,
): Promise<{ taken: null } | { taken: DocumentRow }> {
  // (a title in one line of another script can be longer once it is normalised)
  const key = titleKey(doc.title).slice(0, 600)
  const find = async (): Promise<DocumentRow | undefined> => {
    const rows = await tx.named('specs.recovery.document_taken')<DocumentRow>`
      select area_id as "areaId", kind, name, title, parent, message_id as "messageId" from recovery_documents
      where org_id = ${tx.orgId} and run_id = ${doc.runId} and (name = ${doc.name} or (kind = ${doc.kind} and title_key = ${key}))
        and not (area_id = ${doc.areaId} and kind = ${doc.kind} and name = ${doc.name})
      order by name = ${doc.name} desc limit 1`
    return rows[0]
  }
  const other = await find()
  if (other) return { taken: other }
  // two areas at the same moment: the second waits here for the first, and then finds its row
  const written = await tx.named('specs.recovery.document_claim')<{ id: string }>`
    insert into recovery_documents as d (id, org_id, run_id, area_id, kind, name, title, title_key, parent, message_id, proposal_id, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${doc.runId}, ${doc.areaId}, ${doc.kind}, ${doc.name}, ${doc.title}, ${key}, ${doc.parent}, ${doc.messageId}, ${doc.proposalId}, ${at}, ${at})
    on conflict do nothing returning id`
  if (written.length > 0) return { taken: null }
  const now = await find()
  if (now) return { taken: now }
  await tx.named('specs.recovery.document_again')`
    update recovery_documents set title = ${doc.title}, title_key = ${key}, parent = ${doc.parent}, message_id = ${doc.messageId}, proposal_id = ${doc.proposalId}, updated_at = ${at}
    where org_id = ${tx.orgId} and run_id = ${doc.runId} and area_id = ${doc.areaId} and kind = ${doc.kind} and name = ${doc.name}`
  return { taken: null }
}

/** Two areas became one: what they proposed is of the one that stays. */
export async function moveDocuments(tx: OrgTx, from: string, to: string): Promise<void> {
  await tx.named('specs.recovery.documents_move')`update recovery_documents set area_id = ${to} where org_id = ${tx.orgId} and area_id = ${from}`
}
