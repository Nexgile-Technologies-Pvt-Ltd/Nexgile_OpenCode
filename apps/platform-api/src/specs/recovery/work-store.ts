/**
 * RPO-7.2: the rows of the work on a long recovery run: its jobs (`recovery_jobs`: one for each answer of the project's
 * agent that worked on an area, or looked for features to put together) and the documents its areas proposed
 * (`recovery_documents`: the run's common list). Ask the agent and the Specs tools read and write them too, so this file
 * imports nothing of either.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { RecoveryDocumentKind, RecoveryMerge, RecoveryPath, RecoveryRunState } from '@nexgile/platform-client'
import type { TimedArea } from './estimate.ts'
import type { WorkModel } from './step-models.ts'
import type { AreaBranch, AreaPage } from './store.ts'
import { utcDay } from '../agent-jobs/limits.ts'
import { AFTER_DOCUMENT_MS, queueGoOn } from '../old-system/queue.ts'
import { fullDepthOf } from '../full-depth.ts'
import { titleKey } from '../work-items/extract.ts'
import { uuidArray } from '../work-items/rules.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { chatSubject, whereInLine } from '../../modules/runners/line/work.ts'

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

/** Adds a job of a run with what it follows. */
export const enqueueWith = (tx: OrgTx, job: Parameters<typeof IN_TX.enqueue>[0]) => IN_TX.enqueue(job, tx)

/** Has the work on a run looked at: at once (`why` names what happened, so that one thing asks for it once), or at `at`. */
export async function enqueueWork(tx: OrgTx, runId: string, why: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: RECOVERY_WORK_JOB, payload: { runId }, dedupeKey: `specs-recovery-work:${runId}:${why}`, ...(at ? { runAt: at } : {}) }, tx)
}

// ---- jobs ----

/**
 * `map`: it looks for the parts of the system that no build file shows, before the areas (DGN-1). `sources` (SOU-1): it reads what people wrote and no
 * area read, after the areas.
 */
export type RecoveryJobKind = 'area' | 'merge' | 'sources' | 'map'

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
  /** With `failed`, why. */
  error: string | null
  maxCostUsd: number
  costUsd: number | null
  leaseUntil: Date
  commitSha: string | null
  /** TIM-3: the model that answers; null: the default. */
  model: WorkModel | null
  startedAt: Date
  finishedAt: Date | null
}

const JOB = (tx: OrgTx) => tx.fragment`
  id, run_id as "runId", kind, area_id as "areaId", chat_id as "chatId", message_id as "messageId", state, goes_on as "goesOn", began, error, max_cost_usd::float8 as "maxCostUsd", cost_usd::float8 as "costUsd",
  lease_until as "leaseUntil", commit_sha as "commitSha", model, started_at as "startedAt", finished_at as "finishedAt"`

/** The answer could not begin, because as many workspaces run as the plan allows. It says nothing about the area, so it is no failed try. */
export const NO_MACHINE = 'running_limit'
/** It could not begin, or stopped, and would have later: no machine was free, or a budget in money is used up (CTL-1). */
export const isForLater = (error: string | null): boolean => error === NO_MACHINE || error === 'budget_ended'
/** After a failed try nothing starts for this long, for two in a row twice as long, and so on: a fault that passes costs a run few tries. */
export const FAILED_WAIT_MS = 60_000
/**
 * Until when nothing starts because of the last tries; 0: none failed since the model answered to the end, or since a person had a part tried again. Tries that worked at the
 * same time fail together, as when the model does not answer: they are one in this row, however many `failures` of the run they are.
 */
export function restsUntil(failures: number, jobs: ReadonlyArray<Pick<JobRow, 'state' | 'error' | 'startedAt' | 'finishedAt'>>): number {
  if (failures === 0) return 0
  const endOf = (j: Pick<JobRow, 'finishedAt'>) => j.finishedAt?.getTime() ?? 0
  const worked = Math.max(0, ...jobs.filter((j) => j.state === 'done').map(endOf))
  // what a person stopped says nothing about the next try; one that failed at the moment when another worked is one of the `failures`
  const failed = jobs.filter((j) => j.state === 'failed' && j.error !== 'canceled' && endOf(j) >= worked).toSorted((a, b) => endOf(b) - endOf(a))
  let inARow = 0
  let began = 0
  for (const j of failed) {
    if (inARow === 0 || endOf(j) <= began) {
      inARow += 1
      began = j.startedAt.getTime()
    } else began = Math.min(began, j.startedAt.getTime())
  }
  return failed.length === 0 ? 0 : endOf(failed[0]!) + Math.min(failures, inARow) * FAILED_WAIT_MS
}
/** The last answer, when it found no free machine or no money. */
export function withoutMachine(jobs: readonly JobRow[]): JobRow | null {
  const last = jobs.at(-1)
  return last?.state === 'failed' && isForLater(last.error) ? last : null
}

export async function insertJob(tx: OrgTx, job: { id: string; projectId: string; runId: string; kind: RecoveryJobKind; areaId: string | null; chatId: string; messageId: string; maxCostUsd: number; model: WorkModel | null }, at: Date): Promise<void> {
  await tx.named('specs.recovery.job_insert')`
    insert into recovery_jobs (id, org_id, project_id, run_id, kind, area_id, chat_id, message_id, max_cost_usd, model, lease_until, started_at)
    values (${job.id}, ${tx.orgId}, ${job.projectId}, ${job.runId}, ${job.kind}, ${job.areaId}, ${job.chatId}, ${job.messageId}, ${job.maxCostUsd}, nullif((${{ v: job.model }}::jsonb) -> 'v', 'null'::jsonb), ${new Date(at.getTime() + LEASE_MS)}, ${at})`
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

/** What the long runs of the organisation cost in the UTC day of `nowMs`, the checks of their rules (OLD-3) and the reading for their trees (WHL-1) with them: what ended that day, and the limits of what runs. */
export async function recoverySpendToday(tx: OrgTx, nowMs: number): Promise<{ spentUsd: number; reservedUsd: number }> {
  const { start, end } = utcDay(nowMs)
  const [row] = await tx.named('specs.recovery.spend_today')<{ spentUsd: number; reservedUsd: number }>`
    select
      (coalesce((select sum(cost_usd) from recovery_jobs where org_id = ${tx.orgId} and finished_at >= ${start} and finished_at < ${end}), 0)
        + coalesce((select sum(cost_usd) from rule_verdict_jobs where org_id = ${tx.orgId} and ended_at >= ${start} and ended_at < ${end}), 0)
        + coalesce((select sum(cost_usd) from recovery_readings where org_id = ${tx.orgId} and ended_at >= ${start} and ended_at < ${end}), 0))::float8 as "spentUsd",
      (coalesce((select sum(max_cost_usd) from recovery_jobs where org_id = ${tx.orgId} and state = 'running' and started_at > ${new Date(nowMs - RESERVED_MS)}), 0)
        + coalesce((select sum(max_cost_usd) from rule_verdict_jobs where org_id = ${tx.orgId} and ended_at is null and created_at > ${new Date(nowMs - RESERVED_MS)}), 0)
        + coalesce((select sum(max_cost_usd) from recovery_readings where org_id = ${tx.orgId} and max_cost_usd is not null), 0))::float8 as "reservedUsd"`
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

/** The chat of each area that is still there, and whose it is. */
export async function readAreaChats(tx: OrgTx, runId: string): Promise<Map<string, { chatId: string; userId: string }>> {
  const rows = await tx.named('specs.recovery.area_chats')<{ areaId: string; chatId: string; userId: string }>`
    select distinct on (j.area_id) j.area_id as "areaId", j.chat_id as "chatId", c.user_id as "userId"
    from recovery_jobs j join spec_agent_chats c on c.org_id = j.org_id and c.id = j.chat_id
    where j.org_id = ${tx.orgId} and j.run_id = ${runId} and j.area_id is not null and c.deleted_at is null
    order by j.area_id, j.started_at desc`
  return new Map(rows.map(({ areaId, ...chat }) => [areaId, chat]))
}

/** How long the answers of each area worked until `at`; without the areas that are left out. */
export async function readAreaWork(tx: OrgTx, runId: string, at: Date): Promise<TimedArea[]> {
  return tx.named('specs.recovery.area_work')<TimedArea>`
    select a.repository_id as "repositoryId", a.files, a.state, a.page is not null as "isPage", coalesce(sum(extract(epoch from coalesce(j.finished_at, ${at}) - j.started_at) * 1000), 0)::float8 as "workedMs"
    from recovery_areas a left join recovery_jobs j on j.org_id = a.org_id and j.area_id = a.id
    where a.org_id = ${tx.orgId} and a.run_id = ${runId} and a.state <> 'left_out' group by a.id`
}

// ---- the answer of a job ----

/** An answer of the project's agent that works on a long run: what it may read, use and propose follows from this. */
export interface RecoveryTurn {
  jobId: string
  kind: RecoveryJobKind
  runId: string
  runState: RecoveryRunState
  /** The run takes files that are probably never used too. */
  withUnused: boolean
  /** SOU-1: it reads what people wrote too, and each criterion names what it rests on. */
  withSources: boolean
  /** WHL-7: nothing of the product is built, so there is no code to read, and what people wrote is what its pages rest on. */
  isNew: boolean
  projectId: string
  /** The area it works on (`kind` area); null when the area is gone. */
  area: { words: string[]; id: string; name: string; /** The project's connection to its repository. */ repositoryId: string | null; /** The repository itself, as the tools name it. */ gitRepositoryId: string | null; repositoryName: string; paths: RecoveryPath[]; files: number; branch: AreaBranch | null; /** DGN-2: it is no area of code but a page of the system's design. */ page: AreaPage | null } | null
}

/**
 * Whether this answer may read the repository `gitRepositoryId`. Only an area of code is in one repository: it reads that one. What looks for the parts of the
 * system, reads what people wrote, or writes a page of the design reads all of the project's (the person's rights are checked elsewhere).
 */
export const mayReadRepository = (work: Pick<RecoveryTurn, 'kind' | 'area'>, gitRepositoryId: string): boolean => work.kind !== 'area' || !!work.area?.page || work.area?.gitRepositoryId === gitRepositoryId

/** TIM-3: the model that this answer of a run was given; null: the default. */
export async function modelOfAnswer(tx: OrgTx, messageId: string): Promise<WorkModel | null> {
  const [row] = await tx.named('specs.recovery.answer_model')<{ model: WorkModel | null }>`select model from recovery_jobs where org_id = ${tx.orgId} and message_id = ${messageId}`
  return row?.model ?? null
}

/** The work that this answer is; null: any other answer. */
export async function recoveryTurnOf(tx: OrgTx, messageId: string): Promise<RecoveryTurn | null> {
  const [row] = await tx.named('specs.recovery.turn')<Omit<RecoveryTurn, 'area'> & { areaId: string | null; name: string; repositoryId: string | null; gitRepositoryId: string | null; repositoryName: string; paths: RecoveryPath[]; files: number; words: string[]; branch: AreaBranch | null; page: AreaPage | null }>`
    select j.id as "jobId", j.kind, j.run_id as "runId", r.state as "runState", r.with_unused as "withUnused", r.with_sources as "withSources", r.is_new as "isNew", j.project_id as "projectId", a.id as "areaId", a.name, a.repository_id as "repositoryId", c.git_repository_id as "gitRepositoryId", a.repository_name as "repositoryName", a.paths, a.files, a.words, a.branch,
      case when a.page is not null then jsonb_build_object('kind', a.page, 'key', a.page_key, 'name', a.page_name) end as page
    from recovery_jobs j join recovery_runs r on r.org_id = j.org_id and r.id = j.run_id left join recovery_areas a on a.org_id = j.org_id and a.id = j.area_id
      left join spec_project_repositories c on c.org_id = a.org_id and c.id = a.repository_id
    where j.org_id = ${tx.orgId} and j.message_id = ${messageId}`
  if (!row) return null
  const { areaId, name, repositoryId, gitRepositoryId, repositoryName, paths, files, words, branch, page, ...job } = row
  // a run that began with the switch goes on without it once it is off
  return { ...job, withSources: (job.withSources || job.isNew) && fullDepthOf(tx.orgId), area: areaId === null ? null : { id: areaId, name, repositoryId, gitRepositoryId, repositoryName, paths, files, words, branch, page } }
}

/** A document that a chat proposed for a long run, and what became of it: a proposal still, in the project, or deleted from it. */
export type ChatDocument = Pick<DocumentRow, 'name' | 'title'> & { state: 'proposed' | 'created' | 'deleted' }

/** What the answers of a chat proposed for a long run, with the names it has now; null: a chat of no run. */
export async function runDocumentsOfChat(tx: OrgTx, chatId: string): Promise<ChatDocument[] | null> {
  const [job] = await tx.named('specs.recovery.chat')<{ one: number }>`select 1 as one from recovery_jobs where org_id = ${tx.orgId} and chat_id = ${chatId} limit 1`
  if (!job) return null
  return tx.named('specs.recovery.chat_documents')<ChatDocument>`
    select coalesce(s.name, d.name) as name, coalesce(s.title, d.title) as title,
      case when d.document_id is null then 'proposed' when s.id is null or s.deleted_at is not null then 'deleted' else 'created' end as state
    from recovery_documents d join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
      left join spec_documents s on s.org_id = d.org_id and s.id = d.document_id
    where d.org_id = ${tx.orgId} and m.chat_id = ${chatId} order by d.created_at, d.id`
}

/** Whoever works on the answer is still there; `began`: the agent took it, so from now on it may cost something. */
export async function renewLease(tx: OrgTx, messageId: string, at: Date, began: boolean): Promise<void> {
  await tx.named('specs.recovery.lease')`
    update recovery_jobs set lease_until = ${new Date(at.getTime() + LEASE_MS)}, began = began or ${began} where org_id = ${tx.orgId} and message_id = ${messageId} and state = 'running'`
}

/** TIM-4: the answers of a run that wait in line for a workspace. The agent has not seen them yet, so a pause takes them back. */
export async function answersInLine(tx: OrgTx, running: readonly JobRow[]): Promise<string[]> {
  const waiting: string[] = []
  for (const job of running) if ((await whereInLine(tx, chatSubject(job.messageId)))?.state === 'waiting') waiting.push(job.messageId)
  return waiting
}

/** An answer ended: when it worked on a run, the run is looked at now, not at its next minute. `commits`: what it read, by repository in lower case. */
export async function recoveryAnswerEnded(tx: OrgTx, turn: RecoveryTurn, messageId: string, commits?: ReadonlyMap<string, string>): Promise<void> {
  const commit = turn.area ? commits?.get(turn.area.repositoryName.toLowerCase()) : undefined
  if (commit) await tx.named('specs.recovery.job_commit')`update recovery_jobs set commit_sha = ${commit} where org_id = ${tx.orgId} and message_id = ${messageId}`
  await enqueueWork(tx, turn.runId, `ended:${messageId}`)
}

// ---- the common list ----

export const DESIGN_SUFFIX = '-design'
/** So much of a feature's name fits before it: a file name has at most 64 characters. */
export const DESIGN_OF_CHARS = 64 - DESIGN_SUFFIX.length
/** The file name of the design of a feature: by it Create knows whose design it is. */
export const designNameOf = (feature: string): string => `${feature.slice(0, DESIGN_OF_CHARS).replace(/-+$/, '')}${DESIGN_SUFFIX}`

export type { RecoveryDocumentKind }

export interface DocumentRow {
  areaId: string
  kind: RecoveryDocumentKind
  name: string
  title: string
  parent: string | null
  messageId: string
  proposalId: string
  /** The document that a person made of it. */
  documentId: string | null
}

const DOCUMENT = (tx: OrgTx) => tx.fragment`
  area_id as "areaId", kind, name, title, parent, message_id as "messageId", proposal_id as "proposalId", document_id as "documentId"`

/** What the areas of a run proposed, in the order they did. */
export async function readDocuments(tx: OrgTx, runId: string): Promise<DocumentRow[]> {
  return tx.named('specs.recovery.documents')<DocumentRow>`
    select ${DOCUMENT(tx)} from recovery_documents where org_id = ${tx.orgId} and run_id = ${runId} order by created_at, id`
}

/** Which of these names a feature has, or gets: one of the project, or one that any area of the run proposed. */
export async function featureNames(tx: OrgTx, runId: string, names: readonly string[]): Promise<Set<string>> {
  if (names.length === 0) return new Set()
  const rows = await tx.named('specs.recovery.feature_names')<{ name: string }>`
    select name from recovery_documents where org_id = ${tx.orgId} and run_id = ${runId} and kind = 'feature' and name = any(${textArray(names)}::text[])
    union select d.name from spec_documents d join recovery_runs r on r.org_id = d.org_id and r.project_id = d.project_id
    where r.org_id = ${tx.orgId} and r.id = ${runId} and d.spec_id is null and d.kind = 'feature' and d.name = any(${textArray(names)}::text[]) and d.deleted_at is null and d.retired_at is null`
  return new Set(rows.map((r) => r.name))
}

/** OLD-3: agents still check or write again rules of a proposed document `d`. */
const IN_CHECK = (tx: OrgTx) => tx.fragment`exists (select 1 from rule_verdicts v where v.recovery_document_id = d.id and (v.state in ('check', 'rewrite') or v.to_place is not null))`

/**
 * What the areas of a run proposed, and what of it nobody created yet, in the areas that nothing works on any more (`ended`: the
 * whole run). While the run works (`checking`), a document waits for a person once its rules are checked.
 */
export async function sumDocuments(tx: OrgTx, runId: string, ended: boolean, checking = false): Promise<{ documents: number; created: number; toReview: { areas: number; documents: number }; uncreated: { features: number; designs: number } }> {
  const [row] = await tx.named('specs.recovery.documents_sum')<{ documents: number; created: number; areas: number; waiting: number; features: number; designs: number }>`
    select count(*)::int as documents, count(d.document_id)::int as created, count(distinct a.id) filter (where w.waits)::int as areas, count(*) filter (where w.waits)::int as waiting,
      count(*) filter (where d.document_id is null and d.kind = 'feature')::int as features, count(*) filter (where d.document_id is null and d.kind = 'system_design')::int as designs
    from recovery_documents d join recovery_areas a on a.org_id = d.org_id and a.id = d.area_id
      cross join lateral (select d.document_id is null and (${ended} or a.state in ('done', 'failed')) and not (${checking} and ${IN_CHECK(tx)}) as waits) w
    where d.org_id = ${tx.orgId} and d.run_id = ${runId}`
  const { documents, created, areas, waiting, features, designs } = row!
  return { documents, created, toReview: { areas, documents: waiting }, uncreated: { features, designs } }
}

/** OLD-1: with its last document created, an old system may go on by itself. */
async function whenAllCreated(tx: OrgTx, runId: string): Promise<void> {
  const [run] = await tx.named('specs.recovery.all_created')<{ projectId: string }>`
    select project_id as "projectId" from recovery_runs r where org_id = ${tx.orgId} and id = ${runId} and ended_at is not null
      and not exists (select 1 from recovery_documents d where d.org_id = r.org_id and d.run_id = r.id and d.document_id is null)`
  if (run) await queueGoOn(tx, run.projectId, new Date(Date.now() + AFTER_DOCUMENT_MS))
}

/** How many documents of each area a person created. */
export async function countCreated(tx: OrgTx, runId: string): Promise<Map<string, number>> {
  const rows = await tx.named('specs.recovery.documents_created')<{ areaId: string; created: number }>`
    select area_id as "areaId", count(*)::int as created from recovery_documents where org_id = ${tx.orgId} and run_id = ${runId} and document_id is not null group by area_id`
  return new Map(rows.map((r) => [r.areaId, r.created]))
}

/** The answers that proposed documents, with the chat of each that is still there and whose it is. */
export async function readAnswerChats(tx: OrgTx, messageIds: readonly string[]): Promise<Map<string, { chatId: string; userId: string }>> {
  if (messageIds.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.answer_chats')<{ messageId: string; chatId: string; userId: string }>`
    select m.id as "messageId", c.id as "chatId", c.user_id as "userId" from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
    where m.org_id = ${tx.orgId} and m.id = any(${uuidArray(messageIds)}::uuid[]) and c.deleted_at is null`
  return new Map(rows.map(({ messageId, ...chat }) => [messageId, chat]))
}

/**
 * A person created what an answer proposed. When it is a document of a long run, its area has one less that waits; the
 * features of the run that go under it and were created before it are the answer (`children`), also those of other areas.
 * DGN-3: and the design of a feature that was created before the feature (`designs`), which another answer of the run proposed.
 */
export async function recoveryDocumentCreated(tx: OrgTx, made: { messageId: string; proposalId: string; documentId: string }): Promise<{ children: string[]; designs: string[] }> {
  const [doc] = await tx.named('specs.recovery.document_created')<{ runId: string; kind: RecoveryDocumentKind; name: string }>`
    update recovery_documents set document_id = ${made.documentId} where org_id = ${tx.orgId} and message_id = ${made.messageId} and proposal_id = ${made.proposalId} returning run_id as "runId", kind, name`
  if (doc) await whenAllCreated(tx, doc.runId)
  if (doc?.kind !== 'feature') return { children: [], designs: [] }
  const rows = await tx.named('specs.recovery.documents_under')<{ id: string }>`
    select document_id as id from recovery_documents
    where org_id = ${tx.orgId} and run_id = ${doc.runId} and kind = 'feature' and parent = ${doc.name} and document_id is not null order by created_at, id`
  const designs = await tx.named('specs.recovery.design_before')<{ id: string }>`
    select document_id as id from recovery_documents
    where org_id = ${tx.orgId} and run_id = ${doc.runId} and kind = 'system_design' and name = ${designNameOf(doc.name)} and document_id is not null`
  return { children: rows.map((r) => r.id), designs: designs.map((r) => r.id) }
}

/** BIG-3: the page was taken back: the run has a document that waits again, and what it found of the page's rules is of that one. */
export async function recoveryDocumentTakenBack(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.recovery.verdicts_back')`
    update rule_verdicts v set recovery_document_id = d.id, document_id = null, rule_id = null from recovery_documents d
    where v.org_id = ${tx.orgId} and v.document_id = ${documentId} and d.org_id = v.org_id and d.document_id = v.document_id and d.run_id = v.run_id`
  await tx.named('specs.recovery.document_back')`update recovery_documents set document_id = null where org_id = ${tx.orgId} and document_id = ${documentId}`
}

/** What the key of a page's title begins with; a title's own key has no such sign. */
const PAGE_KEY = 'page:'

/**
 * Puts a document in the list of its run. A name, and a title among the documents of one kind, belongs to the area that
 * proposed it first: another area gets the row that is there (`taken`). The same area may propose its own again, and so may whichever
 * branch has the feature of the tree now (WHL-3).
 */
export async function claimDocument(
  tx: OrgTx,
  doc: {
    runId: string
    areaId: string
    /** The feature of the tree that it is of (WHL-3). */
    featureId?: string
    kind: RecoveryDocumentKind
    name: string
    title: string
    parent: string | null
    messageId: string
    proposalId: string
    /** DGN-2: a page of the system's design, which may be called like the design of a feature. */
    isPage?: boolean
  },
  at: Date,
): Promise<{ taken: null } | { taken: DocumentRow }> {
  // (a title in one line of another script can be longer once it is normalised)
  const key = `${doc.isPage ? PAGE_KEY : ''}${titleKey(doc.title)}`.slice(0, 600)
  const find = async (): Promise<DocumentRow | undefined> => {
    const rows = await tx.named('specs.recovery.document_taken')<DocumentRow>`
      select ${DOCUMENT(tx)} from recovery_documents
      where org_id = ${tx.orgId} and run_id = ${doc.runId} and (name = ${doc.name} or (kind = ${doc.kind} and title_key = ${key}))
        and not (kind = ${doc.kind} and name = ${doc.name} and (area_id = ${doc.areaId} or coalesce(feature_id = ${doc.featureId ?? null}::uuid, false)))
      order by name = ${doc.name} desc limit 1`
    return rows[0]
  }
  const other = await find()
  if (other) return { taken: other }
  // two areas at the same moment: the second waits here for the first, and then finds its row
  const written = await tx.named('specs.recovery.document_claim')<{ id: string }>`
    insert into recovery_documents as d (id, org_id, run_id, area_id, feature_id, kind, name, title, title_key, parent, message_id, proposal_id, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${doc.runId}, ${doc.areaId}, ${doc.featureId ?? null}, ${doc.kind}, ${doc.name}, ${doc.title}, ${key}, ${doc.parent}, ${doc.messageId}, ${doc.proposalId}, ${at}, ${at})
    on conflict do nothing returning id`
  if (written.length > 0) return { taken: null }
  const now = await find()
  if (now) return { taken: now }
  await tx.named('specs.recovery.document_again')`
    update recovery_documents set area_id = ${doc.areaId}, feature_id = ${doc.featureId ?? null}, title = ${doc.title}, title_key = ${key}, parent = ${doc.parent}, message_id = ${doc.messageId}, proposal_id = ${doc.proposalId}, document_id = null, updated_at = ${at}
    where org_id = ${tx.orgId} and run_id = ${doc.runId} and kind = ${doc.kind} and name = ${doc.name} and (area_id = ${doc.areaId} or feature_id = ${doc.featureId ?? null}::uuid)`
  return { taken: null }
}

/**
 * A person had an area's chat propose one of its documents again, before anybody created it: from now on the run's page
 * creates this text, not the one before. A title that another document of the run has leaves the row's own.
 */
export async function proposedAgain(tx: OrgTx, chatId: string, doc: Omit<DocumentRow, 'areaId' | 'documentId'>, at: Date): Promise<void> {
  const key = titleKey(doc.title)
  await tx.named('specs.recovery.document_proposed_again')`
    with own as (
      select d.id, not exists (select 1 from recovery_documents o where o.org_id = d.org_id and o.run_id = d.run_id and o.kind = d.kind and o.title_key = ${key} and o.id <> d.id) as free
      from recovery_documents d join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
      where d.org_id = ${tx.orgId} and m.chat_id = ${chatId} and d.kind = ${doc.kind} and d.name = ${doc.name} and d.document_id is null
    )
    update recovery_documents d set message_id = ${doc.messageId}, proposal_id = ${doc.proposalId}, parent = ${doc.parent}, updated_at = ${at},
      title = case when own.free then ${doc.title} else d.title end, title_key = case when own.free and not starts_with(d.title_key, ${PAGE_KEY}) then ${key} else d.title_key end
    from own where d.org_id = ${tx.orgId} and d.id = own.id`
}

/** Two areas became one: what they proposed is of the one that stays. */
export async function moveDocuments(tx: OrgTx, from: string, to: string): Promise<void> {
  await tx.named('specs.recovery.documents_move')`update recovery_documents set area_id = ${to} where org_id = ${tx.orgId} and area_id = ${from}`
}
