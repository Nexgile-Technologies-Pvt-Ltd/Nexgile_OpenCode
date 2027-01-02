/**
 * WHL-5: the rows of the report of a long run: what the agent and people said of its lines (`recovery_report_lines`, one for a line in all runs
 * of the project), and how the run ended and how far the order of its lines is (`recovery_runs.report`).
 */
import type { OrgTx } from '@nexgile/db'
import type { RecoveryReportChoice, RecoveryReportCost, RecoveryReportEarly, RecoveryReportRun } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { RunRow } from './store.ts'

export interface ReportLineRow {
  id: string
  same: string
  score: number | null
  costs: RecoveryReportCost[]
  reason: string | null
  weighedBy: 'agent' | 'person' | null
  isMoved: boolean
  /** The line that asks the same; its own key: a person said that it is something else. */
  sameAs: string | null
  pointId: string | null
  askedAt: Date | null
  choice: RecoveryReportChoice | null
  decision: string | null
  why: string | null
  decidedBy: string | null
  decidedIn: string | null
  decidedAt: Date | null
  /** The agent job that writes the decision on its page (report-change.ts). */
  changeJobId: string | null
  version: number
}

/** What was said of the lines of a project's reports, by `same`. */
export async function readReportLines(tx: OrgTx, projectId: string): Promise<Map<string, ReportLineRow>> {
  const rows = await tx.named('specs.recovery.report_lines')<ReportLineRow>`
    select id, same_key as same, score, costs, reason, weighed_by as "weighedBy", is_moved as "isMoved", same_as as "sameAs", point_id as "pointId", asked_at as "askedAt", choice, decision, why, decided_by as "decidedBy", decided_in as "decidedIn", decided_at as "decidedAt", change_job_id as "changeJobId", version
    from recovery_report_lines where org_id = ${tx.orgId} and project_id = ${projectId}`
  return new Map(rows.map((r) => [r.same, r]))
}

/** Whoever decides, asks or orders waits here for whoever does it at the same moment in the same project. */
export async function lockReport(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.recovery.report_lock')`select pg_advisory_xact_lock(hashtextextended(${`recovery_report:${projectId}`}, 0))`
}

/** So many of them are kept: a question rests on every file that its answer read. */
const FILES = 500

const NEW: Omit<ReportLineRow, 'id' | 'same' | 'version'> = { score: null, costs: [], reason: null, weighedBy: null, isMoved: false, sameAs: null, pointId: null, askedAt: null, choice: null, decision: null, why: null, decidedBy: null, decidedIn: null, decidedAt: null, changeJobId: null }

/** Which line, and the files of Knowledge that it rests on. */
export interface LineRef {
  same: string
  files: readonly string[]
}
export type LineChange = Partial<Omit<ReportLineRow, 'id' | 'same' | 'version'>>

/** Writes what changed of a line; `isOrder`: a person changed its place or its reason, which is another version of it. */
export async function writeReportLine(tx: OrgTx, projectId: string, { same, files }: LineRef, before: ReportLineRow | undefined, change: LineChange, at: Date, isOrder = false): Promise<void> {
  const r = { ...(before ?? NEW), ...change }
  const step = isOrder ? 1 : 0
  await tx.named('specs.recovery.report_line_write')`
    insert into recovery_report_lines as l (id, org_id, project_id, same_key, files, score, costs, reason, weighed_by, is_moved, same_as, point_id, asked_at, choice, decision, why, decided_by, decided_in, decided_at, change_job_id, version, created_at, updated_at)
    values (${before?.id ?? Bun.randomUUIDv7()}, ${tx.orgId}, ${projectId}, ${same}, ${uuidArray(files.slice(0, FILES))}::uuid[], ${r.score}, ${textArray(r.costs)}::text[], ${r.reason}, ${r.weighedBy}, ${r.isMoved}, ${r.sameAs}, ${r.pointId}::uuid, ${r.askedAt}, ${r.choice}, ${r.decision}, ${r.why}, ${r.decidedBy}::uuid, ${r.decidedIn}::uuid, ${r.decidedAt}, ${r.changeJobId}::uuid, ${1 + step}, ${at}, ${at})
    on conflict (org_id, project_id, same_key) do update set files = excluded.files, score = excluded.score, costs = excluded.costs, reason = excluded.reason, weighed_by = excluded.weighed_by, is_moved = excluded.is_moved, same_as = excluded.same_as, point_id = excluded.point_id, asked_at = excluded.asked_at,
      choice = excluded.choice, decision = excluded.decision, why = excluded.why, decided_by = excluded.decided_by, decided_in = excluded.decided_in, decided_at = excluded.decided_at, change_job_id = excluded.change_job_id, version = l.version + ${step}, updated_at = excluded.updated_at`
}

export interface Weighed extends LineRef {
  score: number
  costs: RecoveryReportCost[]
  reason: string
  /** The line that asks the same, by its key. */
  sameAs: string | null
}

/** What the agent said of these; what a person said, or put somewhere, stays. */
export async function writeWeights(tx: OrgTx, projectId: string, weights: readonly Weighed[], at: Date): Promise<void> {
  if (weights.length === 0) return
  const rows = weights.map((w) => ({ ...w, files: w.files.slice(0, FILES), id: Bun.randomUUIDv7() }))
  await tx.named('specs.recovery.report_weights')`
    insert into recovery_report_lines as l (id, org_id, project_id, same_key, files, score, costs, reason, weighed_by, same_as, created_at, updated_at)
    select w.id, ${tx.orgId}, ${projectId}, w.same, array(select jsonb_array_elements_text(w.files)::uuid), w.score, array(select jsonb_array_elements_text(w.costs)), w.reason, 'agent', w."sameAs", ${at}, ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w(id uuid, same text, files jsonb, score double precision, costs jsonb, reason text, "sameAs" text)
    on conflict (org_id, project_id, same_key) do update set files = excluded.files, score = case when l.is_moved then l.score else excluded.score end, costs = excluded.costs, reason = excluded.reason, weighed_by = 'agent', same_as = coalesce(l.same_as, excluded.same_as), updated_at = excluded.updated_at
      where l.weighed_by is distinct from 'person'`
}

/** Points for many lines at once, in the order of a person who moved one of them; nothing else of these lines changes. */
export async function writeScores(tx: OrgTx, projectId: string, scores: ReadonlyArray<LineRef & { score: number }>, at: Date): Promise<void> {
  if (scores.length === 0) return
  await tx.named('specs.recovery.report_scores')`
    insert into recovery_report_lines as l (id, org_id, project_id, same_key, files, score, created_at, updated_at)
    select w.id, ${tx.orgId}, ${projectId}, w.same, array(select jsonb_array_elements_text(w.files)::uuid), w.score, ${at}, ${at} from jsonb_to_recordset((${{ v: scores.map((s) => ({ ...s, files: s.files.slice(0, FILES), id: Bun.randomUUIDv7() })) }}::jsonb) -> 'v') as w(id uuid, same text, files jsonb, score double precision)
    on conflict (org_id, project_id, same_key) do update set score = excluded.score, updated_at = excluded.updated_at`
}

/** The agent job that writes what was decided of these lines on their page. */
export async function setLineChanges(tx: OrgTx, projectId: string, lines: readonly LineRef[], jobId: string, at: Date): Promise<void> {
  if (lines.length === 0) return
  await tx.named('specs.recovery.report_changes_write')`
    insert into recovery_report_lines as l (id, org_id, project_id, same_key, files, change_job_id, created_at, updated_at)
    select w.id, ${tx.orgId}, ${projectId}, w.same, array(select jsonb_array_elements_text(w.files)::uuid), ${jobId}, ${at}, ${at}
    from jsonb_to_recordset((${{ v: lines.map(({ same, files }) => ({ same, files: files.slice(0, FILES), id: Bun.randomUUIDv7() })) }}::jsonb) -> 'v') as w(id uuid, same text, files jsonb)
    on conflict (org_id, project_id, same_key) do update set change_job_id = excluded.change_job_id, updated_at = excluded.updated_at`
}

/** Nothing of what this job wrote is on a page any more. */
export async function clearLineChanges(tx: OrgTx, jobId: string): Promise<void> {
  await tx.named('specs.recovery.report_changes_clear')`update recovery_report_lines set change_job_id = null where org_id = ${tx.orgId} and change_job_id = ${jobId}`
}

// ---- the run ----

/** How the agent weighs the lines: null before it began. */
export interface ReportOrder {
  state: 'working' | 'weighed' | 'failed'
  error: string | null
  jobId: string | null
  /** All that it cost until now. */
  costUsd: number
}
export interface RunReportRow {
  /** Why it ended before everything was written. */
  early: RecoveryReportEarly | null
  order: ReportOrder | null
  /**
   * That it ended was not said yet: it is said with how much a person has to decide, which is right once the agent said which lines ask the same (`tellEndedOnce`).
   * `by`: who stopped it, and hears nothing of it.
   */
  tell?: { by: string | null } | null
}

export async function readRunReport(tx: OrgTx, runId: string, opts: { lock?: boolean } = {}): Promise<RunReportRow | null> {
  const [row] = await tx.named('specs.recovery.report_row')<{ report: RunReportRow | null }>`
    select report from recovery_runs where org_id = ${tx.orgId} and id = ${runId} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row?.report ?? null
}

/** `writeRun` leaves it as it is. Whoever writes it holds the run's row. */
export async function writeRunReport(tx: OrgTx, runId: string, report: RunReportRow): Promise<void> {
  await tx.named('specs.recovery.report_write')`update recovery_runs set report = ${report as unknown as Record<string, unknown>}::jsonb where org_id = ${tx.orgId} and id = ${runId}`
}

/** The run that wrote documents of this project before this one, and ended. */
export async function runBefore(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'createdAt'>): Promise<string | null> {
  const [row] = await tx.named('specs.recovery.report_before')<{ id: string }>`
    select id from recovery_runs where org_id = ${tx.orgId} and project_id = ${run.projectId} and kind = 'write' and state in ('done', 'stopped') and started_at is not null and (created_at, id) < (${run.createdAt}, ${run.id}::uuid) order by created_at desc, id desc limit 1`
  return row?.id ?? null
}

/** How many runs with a report are listed. */
const RUNS = 50

/** The runs of the project that left a report (`hasReport`), the newest first, with the pages that somebody took over of each. */
export async function reportRuns(tx: OrgTx, projectId: string): Promise<Array<RecoveryReportRun & { documents: string[] }>> {
  const rows = await tx.named('specs.recovery.report_runs')<{ runId: string; createdAt: Date; endedAt: Date | null; documents: string[] }>`
    select r.id as "runId", r.created_at as "createdAt", r.ended_at as "endedAt",
      array(select d.document_id::text from recovery_documents d where d.org_id = r.org_id and d.run_id = r.id and d.document_id is not null) as documents
    from recovery_runs r where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.kind = 'write' and r.started_at is not null and r.state in ('done', 'stopped', 'paused', 'failed')
    order by r.created_at desc, r.id desc limit ${RUNS}`
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), endedAt: r.endedAt?.toISOString() ?? null }))
}

/** Minutes in which something of the run worked: what worked at the same time counts once. */
export async function minutesOf(tx: OrgTx, runId: string, at: Date): Promise<number | null> {
  const [row] = await tx.named('specs.recovery.report_minutes')<{ seconds: number | null }>`
    with work as (
      select tstzrange(started_at, greatest(started_at, coalesce(finished_at, ${at}))) as span from recovery_jobs where org_id = ${tx.orgId} and run_id = ${runId}
      union all select tstzrange(created_at, greatest(created_at, coalesce(ended_at, ${at}))) from rule_verdict_jobs where org_id = ${tx.orgId} and run_id = ${runId}
    )
    select (select sum(extract(epoch from upper(s) - lower(s))) from unnest((select range_agg(span) from work)) s)::float8 as seconds`
  return row?.seconds == null ? null : Math.max(1, Math.round(row.seconds / 60))
}

/** Who may know of a file: whoever keeps it, or brought it; only people that are still there. */
export async function peopleOfFiles(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.report_file_people')<{ id: string; userId: string }>`
    select f.id, m.user_id as "userId" from knowledge_files f join memberships m on m.org_id = f.org_id and m.user_id = case when f.owner_user_id is null then f.created_by else f.owner_user_id end where f.org_id = ${tx.orgId} and f.id = any(${uuidArray(wanted)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.userId]))
}
