/**
 * WHL-5: the agent job `report_change`: what somebody decided in the report of a long run, written on the page that it is about, as suggestions
 * that a person accepts or rejects (docs/specs/recovery-runs.md#the-report; `@nexgile/spec-model/run-report-change`).
 *
 * - A person asks for it for a line that is decided, and names the page: one that somebody took over, and that the line may be about. The
 *   agent works on one page at a time (409 `report_changing`).
 * - A block with a suggestion that waits takes no second one. So what this person decided about the page before, and whose suggestion still
 *   waits, is told to the agent again, and the new suggestions take the place of those.
 * - The agent gets the page, the lines and the decisions, no file and no tool. Its answer names sections by number and the edits are made
 *   here. A requirement that says something else afterwards has the decision as its source, where that stands at an open point.
 * - A decision that was taken back while the agent worked changes nothing.
 */
import type { OrgTx } from '@nexgile/db'
import type { ChangeReportPageBody } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { sourceAnchorsOf } from '@nexgile/spec-model'
import { applyPlaceChanges } from '@nexgile/spec-model/point-changes'
import { buildReportChangePrompt, parseReportChange, sectionsFor, sectionsOf, type PageSection } from '@nexgile/spec-model/run-report-change'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { ApiError } from '../../http/errors.ts'
import { planSuggestions } from '../agent-jobs/block-diff.ts'
import { AgentJobTargetGone, invalidTarget, writeBlockSuggestions } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields } from '../agent-jobs/kinds/report.ts'
import { createAgentJobWith, invalid, type AgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { statementOf } from '../open-points/service.ts'
import { sourcesByPart, type SourceOfText } from '../requirement-sources.ts'
import { settledFeatureText } from '../rule-ids.ts'
import { withdrawSuggestion } from '../suggestions.ts'
import { isWaiting } from './report-lines.ts'
import { clearLineChanges, lockReport, setLineChanges } from './report-store.ts'
import { changeJobs, pagesOfLine, REPORT_CHANGE_KIND } from './report-change-view.ts'
import { lineSeen } from './report-decide.ts'
import { hasReport, reportLines, reportRefused, sideText, type ReportLine } from './report.ts'
import type { WeighEnv } from './report-weigh.ts'
import { modelByStep } from './step-models.ts'
import { readRun, type RunRow } from './store.ts'

/** Decisions that one job writes on a page. */
const DECISIONS = 20

// ---- a person asks ----

/** Has the agent write a decision on a page. */
export async function changePage(env: WeighEnv, tx: OrgTx, projectId: string, runId: string, body: ChangeReportPageBody, userId: string): Promise<RunRow> {
  await lockReport(tx, projectId)
  const run = await readRun(tx, runId, { projectId })
  if (!run) throw new ApiError('not_found')
  if (!hasReport(run)) throw reportRefused('report_not_ready', 'There is a report once the run has ended or is paused.', { state: run.state })
  const { lines, pages } = await reportLines(tx, run, userId)
  const line = await lineSeen(tx, lines, body.line, body.seen)
  if (!line.decided?.text) throw reportRefused('report_nothing_to_change', 'Nobody decided anything here that a page could say.')
  const page = pagesOfLine(line, pages).find((p) => p.documentId === body.documentId)
  if (!page) throw reportRefused('report_nothing_to_change', 'This line is not about that page, or nobody took the page over.')
  const [working] = await tx.named('specs.recovery.report_change_working')<{ id: string }>`
    select id from agent_jobs where org_id = ${tx.orgId} and document_id = ${body.documentId} and kind = ${REPORT_CHANGE_KIND} and status in ('queued', 'dispatched', 'running') limit 1`
  if (working) throw reportRefused('report_changing', 'The agent is writing on this page. Ask again when it is done.')
  // what this person decided about the page before, and whose suggestion waits
  const jobs = await changeJobs(tx, lines.flatMap((l) => (l !== line && l.decided?.text ? (l.row?.changeJobId ?? []) : [])))
  const again = lines.filter((l) => {
    const job = l !== line && l.row?.changeJobId ? jobs.get(l.row.changeJobId) : undefined
    return job !== undefined && l.decided?.text && job.waiting > 0 && job.by === userId && job.documentId === body.documentId
  })
  const same = [line, ...again].slice(0, DECISIONS)
  const job = await createAgentJobWith(env.jobs(), tx, { projectId, kind: REPORT_CHANGE_KIND, reportChange: { runId, documentId: body.documentId, same: same.map((l) => l.same) }, requestedBy: userId, source: 'person', ...(run.modelWord ? { model: run.modelWord } : {}) })
  await setLineChanges(tx, projectId, [line], job.id, new Date(env.jobs().now()))
  return run
}

// ---- the job ----

interface Page {
  id: string
  kind: SpecDocumentKind
  title: string
  markdown: string
  revision: number
  lock: string
}

async function readPage(tx: OrgTx, projectId: string, id: string): Promise<Page | null> {
  const [row] = await tx.named('specs.recovery.report_change_page')<Page>`
    select id, kind, title, markdown, revision::float8 as revision, lock from spec_documents
    where org_id = ${tx.orgId} and id = ${id} and project_id = ${projectId} and spec_id is null and kind in ('feature', 'system_design') and deleted_at is null`
  return row ?? null
}

/** What `onResult` needs from the time the prompt was made. */
interface Shown {
  runId: string
  page: Page
  sections: PageSection[]
  /** The lines with what was decided of them then, the one that was asked about first. */
  lines: Array<{ same: string; text: string }>
}

interface Asked {
  runId: string
  same: string[]
}
const askedOf = (result: Record<string, unknown> | null): Asked | null => {
  const { runId, same } = (result ?? {}) as Partial<Asked>
  return typeof runId === 'string' && Array.isArray(same) ? { runId, same: same.filter((s) => typeof s === 'string') } : null
}

export function reportChangeKind(envOf: () => WeighEnv): AgentJobKind {
  return {
    kind: REPORT_CHANGE_KIND,
    automatable: false,
    modelOf: modelByStep('change_page'),

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (!input.reportChange) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
      const { runId, documentId, same } = input.reportChange
      const page = await readPage(tx, input.projectId, documentId)
      if (!page) throw invalidTarget('document_not_in_project', 'The page is not in this project any more.')
      if (page.lock === 'approved') throw new ApiError('phase_approved', 'This document is approved: reopen it before the agent works on it.')
      return { specId: null, documentId, target: null, baseVersions: [{ documentId, revision: page.revision }], result: { kind: REPORT_CHANGE_KIND, runId, same, counts: { decisions: same.length } } }
    },

    async buildRequest(tx, job) {
      const asked = askedOf(job.result)
      const { requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!asked || !job.documentId) throw new AgentJobTargetGone('document_deleted')
      if (!envOf().isOn({ orgId: job.orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const run = await readRun(tx, asked.runId, { projectId: job.projectId })
      const page = await readPage(tx, job.projectId, job.documentId)
      if (!run || !page) throw new AgentJobTargetGone('document_deleted')
      const found = (await reportLines(tx, run, requestedBy)).lines
      const lines = asked.same.flatMap((same) => found.filter((l) => l.same === same && l.decided?.text))
      if (lines[0]?.same !== asked.same[0]) throw new AgentJobTargetGone('not_decided')
      const all = sectionsOf(page.markdown)
      const sections = sectionsFor(all, lines.flatMap((l) => [l.title, l.decided!.text!, ...l.sides.map((s) => s.says ?? '')]).join('\n'))
      const prompt = buildReportChangePrompt({
        decisions: lines.map((l) => ({ title: l.title, sides: l.sides.map(sideText), holds: l.decided!.text!, why: l.decided!.why })),
        page: { title: page.title, kind: page.kind },
        sections,
        leftOut: all.length - sections.length,
      })
      const context: Shown = { runId: run.id, page, sections, lines: lines.map((l) => ({ same: l.same, text: l.decided!.text! })) }
      return { prompt, context, noFiles: true }
    },

    async onResult(env, job, result, raw) {
      const { runId, page, sections, lines } = raw as Shown
      const { requestedBy, orgId, projectId } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      const changes = parseReportChange(result.reply, sections)
      if (!changes) return { error: 'no_verdict', detail: 'no_sections_block' }
      const now = await env.db.withOrg(
        orgId,
        async (tx) => {
          const run = await readRun(tx, runId, { projectId })
          return run ? (await reportLines(tx, run, requestedBy)).lines.filter((l) => lines.some((o) => o.same === l.same && o.text === l.decided?.text)) : []
        },
        { userId: requestedBy, name: 'specs.recovery.report_change_now' },
      )
      // taken back, or decided otherwise, while the agent worked: nothing it wrote holds
      if (now.length < lines.length) return { error: 'canceled', status: 'canceled' }
      if (changes.length === 0) return { suggestionCount: 0, skippedCount: 0 }
      const { markdown, kind } = page
      const written = applyPlaceChanges(markdown, changes.map((c) => ({ place: sections[c.section]!, text: c.text })))
      // RUL-1: a rule that stays keeps its id, and a new one gets the next
      const reply = kind === 'feature' && env.flagEnabled('specs.rule_evidence', { orgId }) ? await settledFeatureText(env.db, orgId, page.id, markdown, written, []) : written
      const plan = planSuggestions({ base: markdown, reply, kind })
      const { of } = sourcesByPart(decisionsAsSource(now, markdown, reply, kind), plan.suggestions.map((s) => s.markdown), kind)
      await withdrawEarlier(env, job, page.id)
      const { outcome } = await writeBlockSuggestions(env, job, result, page.id, { ...plan, suggestions: plan.suggestions.map((s, i) => ({ ...s, ...(of(i) ? { sources: of(i)! } : {}) })) })
      // the decisions of before are in these suggestions now
      await env.db.withOrg(orgId, (tx) => setLineChanges(tx, projectId, now, job.id, new Date(env.now())), { userId: requestedBy, name: 'specs.recovery.report_change_lines' })
      return outcome
    },
  }
}

/** The one decision that the changed requirements rest on; of several nobody can say which one belongs to which. */
function decisionsAsSource(lines: readonly ReportLine[], before: string, after: string, kind: SpecDocumentKind): SourceOfText[] {
  const point = lines.length === 1 ? lines[0]!.point : null
  if (!point?.decision || isWaiting(point.state)) return []
  const there = new Set(sourceAnchorsOf(before, kind).map((a) => a.text))
  return sourceAnchorsOf(after, kind).filter((a) => a.kind !== 'heading' && !there.has(a.text)).map((anchor) => ({ anchor, checked: { ...statementOf(point), refId: point.id } }))
}

/** What earlier jobs of this kind suggested on the page for the same person, and nobody decided yet. */
async function withdrawEarlier(env: AgentJobsEnv, job: { id: string; orgId: string; requestedBy: string | null }, documentId: string): Promise<void> {
  const rows = await env.db.withOrg(
    job.orgId,
    (tx) => tx.named('specs.recovery.report_change_earlier')<{ id: string }>`
      select s.id from spec_suggestions s join agent_jobs j on j.org_id = s.org_id and j.id::text = s.source_ref ->> 'agentRunId' and j.kind = ${REPORT_CHANGE_KIND}
      where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'pending' and s.source = 'agent' and s.author_user_id = ${job.requestedBy} and j.id <> ${job.id} order by s.created_at, s.id`,
    { name: 'specs.recovery.report_change_earlier' },
  )
  await withdraw(env, job.orgId, job.requestedBy!, job.id, rows.map((r) => r.id))
}

async function withdraw(env: AgentJobsEnv, orgId: string, userId: string, jobId: string, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    try {
      await withdrawSuggestion(env.suggestions, { userId, source: 'agent', sourceRef: `agent-job:${jobId}`, sourceDetails: { agentRunId: jobId } }, orgId, id)
    } catch (err) {
      // somebody decided it in this moment
      if (!(err instanceof ApiError && ['already_decided', 'suggestion_outdated', 'not_found'].includes(err.code))) throw err
    }
  }
}

/** After a decision was taken back or made anew: what the agent suggested because of it, and nobody accepted, goes. */
export async function withdrawChange(env: AgentJobsEnv, orgId: string, jobId: string): Promise<void> {
  const rows = await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.recovery.report_change_waiting')<{ id: string; userId: string }>`
      select s.id, s.author_user_id as "userId" from spec_suggestions s join agent_jobs j on j.org_id = s.org_id and j.id = ${jobId} and j.kind = ${REPORT_CHANGE_KIND} and s.document_id = j.document_id
      where s.org_id = ${tx.orgId} and s.status = 'pending' and s.source = 'agent' and s.source_ref ->> 'agentRunId' = ${jobId} and s.author_user_id is not null`,
    { name: 'specs.recovery.report_change_waiting' },
  )
  for (const userId of new Set(rows.map((r) => r.userId))) await withdraw(env, orgId, userId, jobId, rows.filter((r) => r.userId === userId).map((r) => r.id))
  // what else it had written of other decisions went with it: they can be asked for again
  if (rows.length > 0) await env.db.withOrg(orgId, (tx) => clearLineChanges(tx, jobId), { name: 'specs.recovery.report_change_clear' })
}
