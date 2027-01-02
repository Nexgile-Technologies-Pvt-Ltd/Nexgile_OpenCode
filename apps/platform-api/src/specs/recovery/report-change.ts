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
 * - A page that nobody took over yet (WHL-4) is a draft of the agent, so the same answer goes into its text at once (waiting-page.ts), with the
 *   decision as what the changed requirement rests on. The job keeps what it wrote in place of what, so that taking the decision back puts the
 *   words of before there again, as long as nobody changed them. Once somebody took the page over, its text is theirs.
 * - A decision that was taken back while the agent worked changes nothing. That is looked at before its work is written and, in turn
 *   with whoever decides, once more after it: until then whoever takes it back finds nothing there to take away.
 */
import type { OrgTx } from '@nexgile/db'
import { openPointKey, type ChangeReportPageBody } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { sourceAnchorsOf } from '@nexgile/spec-model'
import { applyPlaceChanges } from '@nexgile/spec-model/point-changes'
import { buildReportChangePrompt, parseReportChange, sectionsFor, sectionsOf, type PageSection } from '@nexgile/spec-model/run-report-change'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { ApiError } from '../../http/errors.ts'
import { planSuggestions } from '../agent-jobs/block-diff.ts'
import { AgentJobTargetGone, invalidTarget, writeBlockSuggestions } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields } from '../agent-jobs/kinds/report.ts'
import { createAgentJobWith, invalid, type AgentJobKind, type AgentJobOutcome, type AgentJobsEnv } from '../agent-jobs/service.ts'
import type { ProposalSource } from '../agent-chat/proposals.ts'
import { authorizeSpecs } from '../authz.ts'
import { statementOf } from '../open-points/service.ts'
import type { OpenPointRow } from '../open-points/store.ts'
import { sourcesByPart, type SourceOfText } from '../requirement-sources.ts'
import { settledFeatureText } from '../rule-ids.ts'
import { withdrawSuggestion } from '../suggestions.ts'
import { filesLeftOut } from './left-out.ts'
import { isWaiting } from './report-lines.ts'
import { clearLineChanges, lockReport, setLineChanges } from './report-store.ts'
import { changeJobs, pagesOfLine, REPORT_CHANGE_KIND } from './report-change-view.ts'
import { lineSeen } from './report-decide.ts'
import { hasLines, reportLines, reportRefused, sideText, type ReportLine } from './report.ts'
import type { WeighEnv } from './report-weigh.ts'
import { modelByStep } from './step-models.ts'
import { markWritten } from './report-waiting.ts'
import { waitingPage, withChanges, writeWaiting, type Wrote } from './waiting-page.ts'
import { readRun, type RunRow } from './store.ts'

/** Decisions that one job writes on a page. */
const DECISIONS = 20

// ---- a person asks ----

/** Has the agent write a decision on a page. */
export async function changePage(env: WeighEnv, tx: OrgTx, projectId: string, runId: string, body: ChangeReportPageBody, userId: string): Promise<RunRow> {
  await lockReport(tx, projectId)
  const run = await readRun(tx, runId, { projectId })
  if (!run) throw new ApiError('not_found')
  if (!hasLines(run)) throw reportRefused('report_not_ready', 'There is a report once the run has written something.', { state: run.state })
  const { lines, pages } = await reportLines(tx, run, userId)
  const line = await lineSeen(tx, lines, body.line, body.seen)
  if (!line.decided?.text) throw reportRefused('report_nothing_to_change', 'Nobody decided anything here that a page could say.')
  // one that waited when the person looked, and that somebody took over since, is changed as what it is now
  const documentId = body.documentId ?? pages.find((p) => p.id === body.pageId)?.documentId ?? null
  const pageId = documentId === null ? body.pageId! : null
  const page = pagesOfLine(line, pages).find((p) => (documentId !== null ? p.documentId === documentId : p.pageId === pageId))
  if (!page) throw reportRefused('report_nothing_to_change', 'This line is not about that page.')
  const [working] = await tx.named('specs.recovery.report_change_working')<{ id: string }>`
    select id from agent_jobs where org_id = ${tx.orgId} and project_id = ${projectId} and kind = ${REPORT_CHANGE_KIND} and status in ('queued', 'dispatched', 'running')
      and (document_id = ${documentId} or result ->> 'pageId' = ${pageId}) limit 1`
  if (working) throw reportRefused('report_changing', 'The agent is writing on this page. Ask again when it is done.')
  // what this person decided about the page before, and whose suggestion waits
  const jobs = await changeJobs(tx, lines.flatMap((l) => (l !== line && l.decided?.text ? (l.row?.changeJobId ?? []) : [])))
  const again = lines.filter((l) => {
    const job = l !== line && l.row?.changeJobId ? jobs.get(l.row.changeJobId) : undefined
    return job !== undefined && l.decided?.text && job.waiting > 0 && job.by === userId && job.documentId !== null && job.documentId === documentId
  })
  const same = [line, ...again].slice(0, DECISIONS)
  const job = await createAgentJobWith(env.jobs(), tx, { projectId, kind: REPORT_CHANGE_KIND, reportChange: { runId, documentId, pageId, same: same.map((l) => l.same) }, requestedBy: userId, source: 'person', leftOutFiles: await filesLeftOut(tx, run), ...(run.modelWord ? { model: run.modelWord } : {}) })
  await setLineChanges(tx, projectId, [line], job.id, new Date(env.jobs().now()))
  return run
}

// ---- the job ----

interface Page {
  id: string
  /** It is the draft of a page that nobody took over. */
  waits: boolean
  kind: SpecDocumentKind
  title: string
  markdown: string
  revision: number
  lock: string
}

async function readPage(tx: OrgTx, projectId: string, id: string): Promise<Page | null> {
  const [row] = await tx.named('specs.recovery.report_change_page')<Omit<Page, 'waits'>>`
    select id, kind, title, markdown, revision::float8 as revision, lock from spec_documents
    where org_id = ${tx.orgId} and id = ${id} and project_id = ${projectId} and spec_id is null and kind in ('feature', 'system_design') and deleted_at is null`
  return row ? { ...row, waits: false } : null
}

/** The page of a job: its document, or the draft that waits; the document of that one once somebody took it over. */
async function pageOf(tx: OrgTx, projectId: string, at: { documentId: string | null; pageId: string | null }): Promise<Page | null> {
  if (at.documentId) return readPage(tx, projectId, at.documentId)
  const page = at.pageId ? await waitingPage(tx, projectId, at.pageId) : null
  if (page?.documentId) return readPage(tx, projectId, page.documentId)
  return page && { id: page.id, waits: true, kind: page.kind, title: page.title, markdown: page.markdown, revision: 0, lock: 'open' }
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
  /** The page that waits (`recovery_documents`); null: the job's document. */
  pageId: string | null
  /** What it wrote into that page. */
  wrote: Wrote[]
}
const askedOf = (result: Record<string, unknown> | null): Asked | null => {
  const { runId, same, pageId, wrote } = (result ?? {}) as Partial<Asked>
  return typeof runId === 'string' && Array.isArray(same) ? { runId, same: same.filter((s) => typeof s === 'string'), pageId: pageId ?? null, wrote: wrote ?? [] } : null
}

const CALLED_OFF: AgentJobOutcome = { error: 'canceled', status: 'canceled' }

export function reportChangeKind(envOf: () => WeighEnv): AgentJobKind {
  return {
    kind: REPORT_CHANGE_KIND,
    automatable: false,
    modelOf: modelByStep('change_page'),

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (!input.reportChange) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
      const { runId, documentId, pageId, same } = input.reportChange
      const page = await pageOf(tx, input.projectId, { documentId, pageId })
      if (!page) throw invalidTarget('document_not_in_project', 'The page is not in this project any more.')
      if (page.lock === 'approved') throw new ApiError('phase_approved', 'This document is approved: reopen it before the agent works on it.')
      const result = { kind: REPORT_CHANGE_KIND, runId, same, counts: { decisions: same.length } }
      if (page.waits) return { specId: null, documentId: null, target: null, baseVersions: [], result: { ...result, pageId } }
      return { specId: null, documentId: page.id, target: null, baseVersions: [{ documentId: page.id, revision: page.revision }], result }
    },

    async buildRequest(tx, job) {
      const asked = askedOf(job.result)
      const { requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!asked || !(job.documentId ?? asked.pageId)) throw new AgentJobTargetGone('document_deleted')
      if (!envOf().isOn({ orgId: job.orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const run = await readRun(tx, asked.runId, { projectId: job.projectId })
      const page = await pageOf(tx, job.projectId, { documentId: job.documentId, pageId: asked.pageId })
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
      /** The lines as they are now: those whose decision holds still, and whether another one was decided otherwise. */
      const linesNow = async (tx: OrgTx) => {
        const run = await readRun(tx, runId, { projectId })
        const found = run ? (await reportLines(tx, run, requestedBy)).lines.filter((l) => lines.some((o) => o.same === l.same)) : []
        const hold = found.filter((l) => lines.some((o) => o.same === l.same && o.text === l.decided?.text))
        return { hold, isOtherwise: hold.length < found.length }
      }
      const { hold: now } = await env.db.withOrg(orgId, linesNow, { userId: requestedBy, name: 'specs.recovery.report_change_now' })
      // taken back, or decided otherwise, while the agent worked: nothing it wrote holds
      if (now.length < lines.length) return CALLED_OFF
      /** The decisions are in what it wrote now, and taking one back takes that away. Whoever did it while this was written found nothing yet, so it goes here. */
      const written = async (outcome: AgentJobOutcome): Promise<AgentJobOutcome> => {
        const isOtherwise = await env.db.withOrg(
          orgId,
          async (tx) => {
            await lockReport(tx, projectId)
            const then = await linesNow(tx)
            await setLineChanges(tx, projectId, then.hold, job.id, new Date(env.now()))
            return then.isOtherwise
          },
          { userId: requestedBy, name: 'specs.recovery.report_change_lines' },
        )
        if (!isOtherwise) return outcome
        await withdrawChange(env, orgId, job.id)
        // the other decisions that it had written can be asked for again
        await env.db.withOrg(orgId, (tx) => clearLineChanges(tx, job.id), { name: 'specs.recovery.report_change_clear' })
        return CALLED_OFF
      }
      if (changes.length === 0) {
        // the page says it already
        if (page.waits) await env.db.withOrg(orgId, (tx) => markWritten(tx, projectId, page.id, flagsOn(now, page.id)), { userId: requestedBy, name: 'specs.recovery.report_change_there' })
        return { suggestionCount: 0, skippedCount: 0 }
      }
      if (page.waits) {
        const outcome = await writeInto(env, job, page, changes.map((c) => ({ before: sections[c.section]!.text, after: c.text })), now)
        return 'error' in outcome ? outcome : written(outcome)
      }
      const { markdown, kind } = page
      const changed = applyPlaceChanges(markdown, changes.map((c) => ({ place: sections[c.section]!, text: c.text })))
      // RUL-1: a rule that stays keeps its id, and a new one gets the next
      const reply = kind === 'feature' && env.flagEnabled('specs.rule_evidence', { orgId }) ? await settledFeatureText(env.db, orgId, page.id, markdown, changed, []) : changed
      const plan = planSuggestions({ base: markdown, reply, kind })
      const { of } = sourcesByPart(decisionsAsSource(now, markdown, reply, kind), plan.suggestions.map((s) => s.markdown), kind)
      await withdrawEarlier(env, job, page.id)
      const { outcome } = await writeBlockSuggestions(env, job, result, page.id, { ...plan, suggestions: plan.suggestions.map((s, i) => ({ ...s, ...(of(i) ? { sources: of(i)! } : {}) })) })
      return written(outcome)
    },
  }
}

/** The changes into the draft of a page that waits, as it is at this moment. When somebody took it over since the agent read it, its text is theirs: they ask again. */
async function writeInto(env: AgentJobsEnv, job: { id: string; orgId: string; projectId: string; requestedBy: string | null }, page: Page, changes: readonly Wrote[], decided: readonly ReportLine[]): Promise<AgentJobOutcome> {
  return env.db.withOrg(
    job.orgId,
    async (tx): Promise<AgentJobOutcome> => {
      const now = await waitingPage(tx, job.projectId, page.id, { lock: true })
      if (!now) return { error: 'target_gone', detail: 'document_deleted' }
      if (now.documentId || now.card.applied) return { error: 'target_gone', detail: 'taken_over' }
      const { markdown, made } = withChanges(now.markdown, changes)
      const point = pointOf(decided)
      if (made.length > 0 && !(await writeWaiting(tx, now, markdown, point ? { add: (a) => ({ anchor: a.id, anchorText: a.text, point: openPointKey(point.number), decided: true }) } : {}))) return { error: 'turn_failed', detail: 'page_too_long' }
      if (made.length === changes.length) await markWritten(tx, job.projectId, now.id, flagsOn(decided, now.id))
      await tx.named('specs.recovery.report_change_wrote')`update agent_jobs set result = result || ${{ wrote: made }}::jsonb where org_id = ${tx.orgId} and id = ${job.id}`
      return { suggestionCount: 0, skippedCount: changes.length - made.length }
    },
    { ...(job.requestedBy ? { userId: job.requestedBy } : {}), name: 'specs.recovery.report_change_into' },
  )
}

/** The words of before in a page that still waits, wherever nobody changed them since. */
async function putBack(env: AgentJobsEnv, orgId: string, jobId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const [job] = await tx.named('specs.recovery.report_change_job')<{ projectId: string; result: Record<string, unknown> | null }>`
        select project_id as "projectId", result from agent_jobs where org_id = ${tx.orgId} and id = ${jobId} and kind = ${REPORT_CHANGE_KIND} for no key update`
      const asked = askedOf(job?.result ?? null)
      if (!job || !asked?.pageId || asked.wrote.length === 0) return
      const page = await waitingPage(tx, job.projectId, asked.pageId, { lock: true })
      if (page && !page.documentId && !page.card.applied) {
        const { markdown, made } = withChanges(page.markdown, asked.wrote.map(({ before, after }) => ({ before: after, after: before })))
        // the lines that came with the decision rest on it no more
        const isOf = (s: ProposalSource) => 'point' in s && made.some((m) => m.before.includes(s.anchorText) && !m.after.includes(s.anchorText))
        if (made.length > 0) await writeWaiting(tx, page, markdown, { drop: isOf })
      }
      await tx.named('specs.recovery.report_change_unwrote')`update agent_jobs set result = result || '{"wrote": []}'::jsonb where org_id = ${tx.orgId} and id = ${jobId}`
      await clearLineChanges(tx, jobId)
    },
    { name: 'specs.recovery.report_change_put_back' },
  )
}

/** The flags of a page that waits which these lines are about. */
const flagsOn = (lines: readonly ReportLine[], pageId: string): number[] => lines.flatMap((l) => l.waits?.at.flatMap((a) => (a.pageId === pageId ? [a.n] : [])) ?? [])

/** The one open point of these decisions, as far as it is decided there. */
function pointOf(lines: readonly ReportLine[]): OpenPointRow | null {
  const point = lines.length === 1 ? lines[0]!.point : null
  return point?.decision && !isWaiting(point.state) ? point : null
}

/** The one decision that the changed requirements rest on; of several nobody can say which one belongs to which. */
function decisionsAsSource(lines: readonly ReportLine[], before: string, after: string, kind: SpecDocumentKind): SourceOfText[] {
  const point = pointOf(lines)
  if (!point) return []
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
  await putBack(env, orgId, jobId)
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
