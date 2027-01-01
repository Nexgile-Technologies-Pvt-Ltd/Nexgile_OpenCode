/** WHL-1: the pieces of the reading of a run (`recovery_readings`). Whoever changes them holds the run's row. */
import type { OrgTx } from '@nexgile/db'
import type { TreeAnswer, TreeDiffers } from '@nexgile/spec-model/product-reading'
import { uuidArray } from '../work-items/rules.ts'
import type { DocumentPiece } from './read-parts.ts'
import type { KeptOrder } from './orders.ts'
import type { KnownPage } from './reading-tree.ts'
import type { WorkModel } from './step-models.ts'
import type { RunRow } from './store.ts'
import type { KeptFinding } from './tree-findings.ts'

export type ReadingKind = 'code' | 'documents' | 'tree' | 'repair' | 'compare'
export type ReadingState = 'waiting' | 'running' | 'done' | 'failed'

/** What a piece is about. */
export interface ReadingPart {
  /** Of the code: the files that the reader sees, and those beside them that nobody opens. */
  files?: string[]
  rest?: string[]
  /**
   * WLK-3: those of both that changed since the last run (written-before.ts). Absent: there was none, or nobody can say. Of documents: those of the
   * repositories, each with its connection in front (`fileKey`).
   */
  changed?: string[]
  /** The files are shown whole, not as outlines. */
  isWhole?: boolean
  /** A half of a part whose answers could not be used: one more bad answer divides it again. */
  isHalf?: true
  /** Of the documents. */
  pieces?: DocumentPiece[]
  /** Of the tree: the pages that the project had when it was asked for. */
  pages?: KnownPage[]
  /** Of a comparison: the codes of the features whose documents are held against their code. */
  features?: string[]
}

/** What came of it: findings of a part; the tree; what differs, by the code of the feature. */
export interface ReadingAnswer {
  findings?: KeptFinding[]
  /** WLK-2: texts in what it read that tell an agent what to do. */
  orders?: KeptOrder[]
  tree?: TreeAnswer
  differs?: Record<string, TreeDiffers[]>
}

export interface ReadingRow {
  id: string
  runId: string
  projectId: string
  position: number
  kind: ReadingKind
  /** The project's connection, of a part of the code. */
  repositoryId: string | null
  commitSha: string | null
  part: ReadingPart
  state: ReadingState
  /** Answers that could not be used. */
  tries: number
  agentJobId: string | null
  /** What its agent job may cost; null once that ended and its cost is counted. */
  maxCostUsd: number | null
  costUsd: number
  answer: ReadingAnswer | null
  error: string | null
  /** TIM-3: the model of its last agent job; null: the default. */
  model: WorkModel | null
  startedAt: Date | null
  endedAt: Date | null
}

export type NewReading = Pick<ReadingRow, 'id' | 'position' | 'kind' | 'repositoryId' | 'commitSha' | 'part'>

const READING = (tx: OrgTx) => tx.fragment`
  id, run_id as "runId", project_id as "projectId", position, kind, repository_id as "repositoryId", commit_sha as "commitSha", part, state, tries, agent_job_id as "agentJobId", max_cost_usd::float8 as "maxCostUsd",
  cost_usd::float8 as "costUsd", answer, error, model, started_at as "startedAt", ended_at as "endedAt"`

/** Rows of one statement: a part can name the many thousand files that nobody opens. */
const AT_ONCE = 20

export async function insertReadings(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>, rows: readonly NewReading[], at: Date): Promise<void> {
  for (let i = 0; i < rows.length; i += AT_ONCE) {
    await tx.named('specs.recovery.readings_insert')`
      insert into recovery_readings (id, org_id, project_id, run_id, position, kind, repository_id, commit_sha, part, created_at)
      select w.id, ${tx.orgId}, ${run.projectId}, ${run.id}, w.position, w.kind, w."repositoryId", w."commitSha", w.part, ${at}
      from jsonb_to_recordset((${{ v: rows.slice(i, i + AT_ONCE) }}::jsonb) -> 'v') as w(id uuid, position int, kind text, "repositoryId" uuid, "commitSha" text, part jsonb)`
  }
}

export async function readReadings(tx: OrgTx, runId: string): Promise<ReadingRow[]> {
  return tx.named('specs.recovery.readings')<ReadingRow>`select ${READING(tx)} from recovery_readings where org_id = ${tx.orgId} and run_id = ${runId} order by position, id`
}

/** How far the pieces are, without what they hold. */
export type ReadingHead = Omit<ReadingRow, 'part' | 'answer'>

export async function readReadingHeads(tx: OrgTx, runId: string): Promise<ReadingHead[]> {
  return tx.named('specs.recovery.reading_heads')<ReadingHead>`
    select id, run_id as "runId", project_id as "projectId", position, kind, repository_id as "repositoryId", commit_sha as "commitSha", state, tries, agent_job_id as "agentJobId", max_cost_usd::float8 as "maxCostUsd",
      cost_usd::float8 as "costUsd", error, model, started_at as "startedAt", ended_at as "endedAt"
    from recovery_readings where org_id = ${tx.orgId} and run_id = ${runId} order by position, id`
}

/** The files of Knowledge that were read to make the tree of a run, each of them to its end. */
export async function filesOfTheTree(tx: OrgTx, runId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.recovery.tree_files')<{ id: string }>`
    select p ->> 'id' as id from recovery_readings r cross join lateral jsonb_array_elements(r.part -> 'pieces') p
    where r.org_id = ${tx.orgId} and r.run_id = ${runId} and r.kind = 'documents' and p ->> 'kind' = 'knowledge' group by 1
    having bool_and(r.state = 'done') and bool_or((p ->> 'isLast')::boolean)`
  return new Set(rows.map((r) => r.id))
}

/** The files of Knowledge that one of these runs read to the end, and that have no newer version since that run began. */
export async function filesReadSince(tx: OrgTx, runIds: readonly string[]): Promise<Set<string>> {
  const rows = await tx.named('specs.recovery.files_read_since')<{ id: string }>`
    select distinct f.id from (
      select r.run_id, (p ->> 'id')::uuid as id from recovery_readings r cross join lateral jsonb_array_elements(r.part -> 'pieces') p
      where r.org_id = ${tx.orgId} and r.run_id = any(${uuidArray(runIds)}::uuid[]) and r.kind = 'documents' and p ->> 'kind' = 'knowledge' group by 1, 2
      having bool_and(r.state = 'done') and bool_or((p ->> 'isLast')::boolean)
    ) f join recovery_runs b on b.org_id = ${tx.orgId} and b.id = f.run_id
    where not exists (select 1 from knowledge_versions v where v.org_id = ${tx.orgId} and v.file_id = f.id and v.uploaded_at > b.created_at)`
  return new Set(rows.map((r) => r.id))
}

export async function readingOfJob(tx: OrgTx, agentJobId: string): Promise<ReadingRow | null> {
  const [row] = await tx.named('specs.recovery.reading_of_job')<ReadingRow>`select ${READING(tx)} from recovery_readings where org_id = ${tx.orgId} and agent_job_id = ${agentJobId}`
  return row ?? null
}

/** Writes what changes of a piece while it is worked on. */
export async function writeReading(tx: OrgTx, row: ReadingHead & { answer?: ReadingAnswer | null; part?: ReadingPart }): Promise<void> {
  await tx.named('specs.recovery.reading_write')`
    update recovery_readings set state = ${row.state}, tries = ${row.tries}, agent_job_id = ${row.agentJobId}, max_cost_usd = ${row.maxCostUsd}, cost_usd = ${row.costUsd}, error = ${row.error}, model = nullif((${{ v: row.model }}::jsonb) -> 'v', 'null'::jsonb), started_at = ${row.startedAt}, ended_at = ${row.endedAt},
      answer = ${row.answer === undefined ? tx.fragment`answer` : row.answer === null ? null : tx.fragment`(${{ v: row.answer }}::jsonb) -> 'v'`},
      part = ${row.part === undefined ? tx.fragment`part` : tx.fragment`(${{ v: row.part }}::jsonb) -> 'v'`}
    where org_id = ${tx.orgId} and id = ${row.id}`
}

/** How the agent job of a piece ended; null: it goes on, or is gone. */
export interface EndedJob {
  id: string
  status: string
  error: string | null
  detail: string | null
  costUsd: number | null
  began: boolean
  endedAt: Date
}

/** Of these agent jobs, those that are over, and those that are not there any more. */
export async function endedJobs(tx: OrgTx, ids: readonly string[]): Promise<Map<string, EndedJob | null>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.reading_jobs')<Omit<EndedJob, 'endedAt'> & { endedAt: Date | null }>`
    select id, status, error_code as error, error_detail as detail, cost_usd::float8 as "costUsd", started_at is not null as began, finished_at as "endedAt"
    from agent_jobs where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])`
  const known = new Map(rows.map((r) => [r.id, r]))
  return new Map(ids.flatMap((id): Array<[string, EndedJob | null]> => {
    const job = known.get(id)
    return job === undefined ? [[id, null]] : job.endedAt ? [[id, { ...job, endedAt: job.endedAt }]] : []
  }))
}

// ---- what it waits for ----

/** After a job that failed nothing starts for this long, after two in a row twice as long. */
const FAILED_WAIT_MS = 60_000
const NO_MACHINE_WAIT_MS = 5 * 60_000
/** Ends that say that the plan has no room for a machine now: that is no failed job. */
export const NO_MACHINE: ReadonlySet<string> = new Set(['running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended'])
export const waitAfter = (error: string, failures: number): number => (NO_MACHINE.has(error) ? NO_MACHINE_WAIT_MS : failures * FAILED_WAIT_MS)

/** Until when no piece starts, because of the end of the last one, and whether that was only a machine that is not free; null: it waits for nothing. */
export function waitsUntil(readings: ReadonlyArray<Pick<ReadingRow, 'state' | 'error' | 'endedAt'>>, failures: number): { until: number; noMachine: boolean } | null {
  const last = readings.filter((r) => r.endedAt !== null && r.error !== null).sort((a, b) => b.endedAt!.getTime() - a.endedAt!.getTime())[0]
  return last && last.state === 'waiting' ? { until: last.endedAt!.getTime() + waitAfter(last.error!, failures), noMachine: NO_MACHINE.has(last.error!) } : null
}
