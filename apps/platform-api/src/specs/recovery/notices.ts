/**
 * RPO-7.3: who hears what of a long recovery run (docs/specs/recovery-runs.md). A run goes on for days while nobody looks at it, so
 * the person it works for is told of what they have to do something about, and of nothing else:
 *
 * - `areas_ready`: areas have documents to look at, their rules checked (OLD-3), or questions to answer; at most one an hour, for
 *   all that became ready since the last one;
 * - `budget_low`: most of the budget is spent; once for each budget;
 * - `paused`, with its reason. That the limit of a day is reached is said once for a run: it goes on by itself, day after day;
 * - `ended`: every area is done, or somebody else stopped it. With `specs.full_depth` it says in three lines what the report has (WHL-5), and opens that; it is said once the lines have their order.
 *
 * Nobody is told of what they did themselves. A notification has the name of an area (when it is about one), counts and
 * codes, never the name of a document or a question. The caller holds the run's row.
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_LIMITS, type RecoveryPause } from '@nexgile/platform-client'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { fullDepthOf } from '../full-depth.ts'
import { countVerdicts } from '../rule-verdicts/store.ts'
import { readRunReport, writeRunReport } from './report-store.ts'
import { hasReport, reportSummary } from './report.ts'
import { countAreas, writeRun, type RunRow } from './store.ts'
import { enqueueWork, sumDocuments } from './work-store.ts'

export const READY_EVERY_MS = 3_600_000

export interface RecoveryNoticeEnv {
  notifier?: SpecsNotifier
}

/** Whom a run works for, and the project it is of; null: nobody is left to tell. */
async function about(tx: OrgTx, run: RunRow) {
  const userId = run.startedBy ?? run.createdBy
  const [project] = await tx.named('specs.recovery.notice_project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${run.projectId}`
  return userId && project ? { recipients: [userId], payload: { projectId: run.projectId, projectKey: project.key, runId: run.id, ...(run.kind === 'check' ? { kind: run.kind } : {}) } } : null
}

/** Areas that became ready (the pages of the design come right before the end, which says how many documents wait): at once, or (`next`) once an hour is over since the last notification. */
export async function tellReady(tx: OrgTx, env: RecoveryNoticeEnv, run: RunRow, at: Date): Promise<{ run: RunRow; next: Date | null }> {
  const [row] = await tx.named('specs.recovery.areas_ready')<{ areas: number; documents: number; questions: number; name: string | null }>`
    select count(*)::int as areas, coalesce(sum(a.documents), 0)::int as documents, coalesce(sum(a.questions), 0)::int as questions, min(a.name) as name from recovery_areas a
      cross join lateral (
        select coalesce(bool_or(v.state in ('check', 'rewrite') or v.to_place is not null), false) as open, max(v.checked_at) as at
        from recovery_documents d join rule_verdicts v on v.recovery_document_id = d.id where d.org_id = a.org_id and d.area_id = a.id
      ) c
    where a.org_id = ${tx.orgId} and a.run_id = ${run.id} and a.state = 'done' and a.page is null and a.documents + a.questions > 0 and not (c.open and ${run.state === 'running'})
      and (${run.readyToldAt}::timestamptz is null or greatest(a.finished_at, c.at) > ${run.readyToldAt}::timestamptz)`
  const { areas, documents, questions, name } = row!
  if (areas === 0) return { run, next: null }
  if (run.readyToldAt && at.getTime() < run.readyToldAt.getTime() + READY_EVERY_MS) return { run, next: new Date(run.readyToldAt.getTime() + READY_EVERY_MS) }
  const to = await about(tx, run)
  if (to) await env.notifier?.notify(tx, { type: 'specs.recovery_run.areas_ready', orgId: tx.orgId, recipients: to.recipients, payload: { ...to.payload, areas, documents, questions, name: areas === 1 ? name!.slice(0, 200) : null, ...(run.way === 'tree' ? { way: run.way } : {}) }, dedupeKey: `recovery:${run.id}:ready:${at.getTime()}` })
  const next: RunRow = { ...run, readyToldAt: at }
  await writeRun(tx, next, at)
  return { run: next, next: null }
}

/** Has the work looked at once the next notification is due: a run that is paused is not looked at by itself. */
export async function tellReadyLater(tx: OrgTx, run: RunRow, next: Date | null): Promise<void> {
  if (next && run.state === 'paused') await enqueueWork(tx, run.id, `ready:${next.getTime()}`, next)
}

/** Most of the budget is spent, and the run still works. */
export async function tellBudget(tx: OrgTx, env: RecoveryNoticeEnv, run: RunRow, at: Date): Promise<RunRow> {
  const { budgetUsd, spentUsd } = run
  if (run.state !== 'running' || budgetUsd === null || run.budgetToldUsd === budgetUsd || spentUsd < budgetUsd * RECOVERY_LIMITS.budgetTold || spentUsd >= budgetUsd) return run
  const to = await about(tx, run)
  if (to) await env.notifier?.notify(tx, { type: 'specs.recovery_run.budget_low', orgId: tx.orgId, recipients: to.recipients, payload: { ...to.payload, spentUsd: cents(spentUsd), budgetUsd }, dedupeKey: `recovery:${run.id}:budget:${budgetUsd}` })
  const next: RunRow = { ...run, budgetToldUsd: budgetUsd }
  await writeRun(tx, next, at)
  return next
}
const cents = (usd: number) => Math.round(usd * 100) / 100

/** The run is paused: by the work (no `actorId`) or by a person. */
export async function tellPaused(tx: OrgTx, env: RecoveryNoticeEnv, run: RunRow, reason: RecoveryPause, at: Date, actorId: string | null = null): Promise<RunRow> {
  if (reason === 'daily_limit' && run.dayTold) return run
  const to = await about(tx, run)
  if (to) await env.notifier?.notify(tx, { type: 'specs.recovery_run.paused', orgId: tx.orgId, recipients: to.recipients, payload: { ...to.payload, reason }, actorId, dedupeKey: `recovery:${run.id}:paused:${at.getTime()}` })
  if (reason !== 'daily_limit') return run
  const next: RunRow = { ...run, dayTold: true }
  await writeRun(tx, next, at)
  return next
}

/**
 * WLK-2: says that a run ended, where that waited for the order of its report: the message has the number of lines that the report has, and the agent joins those that
 * ask the same. Said once: when the order is there, when it could not be made, and at the latest `ENDED_TOLD_MS` after the end. The caller holds the run's row.
 */
export async function tellEndedOnce(tx: OrgTx, env: RecoveryNoticeEnv, run: RunRow): Promise<void> {
  const report = await readRunReport(tx, run.id, { lock: true })
  if (!report?.tell || (run.state !== 'done' && run.state !== 'stopped')) return
  const counts = await countAreas(tx, [run.id])
  const of = (state: string) => counts.find((c) => c.state === state)?.areas ?? 0
  await tellEnded(tx, env, run, run.state, { done: of('done'), failed: of('failed') }, report.tell.by)
  await writeRunReport(tx, run.id, { ...report, tell: null })
}
export const ENDED_TOLD_MS = 15 * 60_000

/** The run ended; what still waits for a person is said with it, so that nothing is told twice. */
export async function tellEnded(tx: OrgTx, env: RecoveryNoticeEnv, run: RunRow, state: 'done' | 'stopped', counts: { done: number; failed: number }, actorId: string | null): Promise<void> {
  const to = await about(tx, run)
  if (!to || !env.notifier) return
  const { toReview } = await sumDocuments(tx, run.id, true)
  const rules = (await countVerdicts(tx, [run.id])).get(run.id)
  const checked = rules ? { rules: { agree: rules.agree, person: rules.person, ...(rules.toAccept > 0 && { toAccept: rules.toAccept }) } } : {}
  const [recipient] = to.recipients
  const report = recipient && hasReport(run) && fullDepthOf(tx.orgId) ? { report: await reportSummary(tx, run, recipient, run.endedAt ?? new Date()) } : {}
  await env.notifier.notify(tx, { type: 'specs.recovery_run.ended', orgId: tx.orgId, recipients: to.recipients, payload: { ...to.payload, state, ...counts, documents: toReview.documents, ...checked, ...report }, actorId, dedupeKey: `recovery:${run.id}:ended` })
}
