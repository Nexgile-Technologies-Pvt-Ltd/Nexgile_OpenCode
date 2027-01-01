/**
 * What a wrong assumption changes (REG-4): the agent job `point_changes`, which rewrites the requirements that rest on
 * it as suggestions, and proposes a follow-up for each finished work item that built them.
 *
 * - A person who may edit the project's documents starts it from the point's page (`startChanges`), once at a time. Only
 *   that route creates the job; SAG-01's create route does not list the kind.
 * - The agent reads its prompt only (`noFiles`): the assumption, what holds, and the text of each place, numbered. Its
 *   answer names places by number and the edits are made here (`applyPlaceChanges`), so a suggestion can touch nothing
 *   else. Designs are listed for the person and left alone.
 * - A suggestion carries the point's outcome as the source of the places it changes. Once it is accepted, the place
 *   rests on what holds and no longer on the wrong assumption (`source-rows.ts`).
 * - Asked again while a suggestion of an earlier job still waits, the new words take its place (`withdrawEarlier`): nobody
 *   has to choose between two suggestions of the agent for one requirement.
 * - Follow-ups are kept in the job's report. A person makes a work item of one (`createFollowUp`), once; the report,
 *   and with it the proposals nobody took up, is cleared with the others after 90 days.
 */
import type { OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus, openPointKey, type AgentJobStatus, type OpenPointDocument, type PointFollowUp, type RestsOnPoint } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { resolveSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model'
import { applyPlaceChanges, buildPointChangesPrompt, changePlacesOf, fittingPlaces, parsePointChanges, POINT_CHANGES_LIMITS, type ChangePlace } from '@nexgile/spec-model/point-changes'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { planSuggestions } from '../agent-jobs/block-diff.ts'
import { AgentJobTargetGone, invalidTarget, writeBlockSuggestions } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { createAgentJobWith, invalid, registerAgentJobKind, type AgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { authorizeSpecs } from '../authz.ts'
import { lockProject } from '../project-docs.ts'
import { sourcesByPart, textArray, type SourceOfText, type SourceReader } from '../requirement-sources.ts'
import type { SpecsChangeActor } from '../store.ts'
import { withdrawSuggestion } from '../suggestions.ts'
import { createWorkItem, type WorkItemActor, type WorkItemsContext } from '../work-items/service.ts'
import { isDesign, itemsOn, placesOn, restsOn } from './rests.ts'
import { lockedPoint, openPointsOn, requireOpenPoints, rightsOn, statementOf, type OpenPointsEnv } from './service.ts'
import { pointDocuments, readPoint, type OpenPointRow } from './store.ts'

export const POINT_CHANGES_KIND = 'point_changes'

/** The job's own part of its report (`agent_jobs.result`). */
interface PointChangesReport {
  kind: typeof POINT_CHANGES_KIND
  pointId: string
  counts: Record<string, number>
  documents?: Array<{ documentId: string; suggestions: number }>
  followUps?: PointFollowUp[]
}
const reportOf = (result: Record<string, unknown> | null): Partial<PointChangesReport> => (result ?? {}) as Partial<PointChangesReport>

// ── the job ─────────────────────────────────────────────────────────────────

interface TextRow {
  id: string
  kind: SpecDocumentKind
  title: string
  markdown: string
  revision: number
}

/** The documents of these places with their text as it is stored, in the order of the places. */
async function textsOf(tx: OrgTx, ids: readonly string[]): Promise<TextRow[]> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return []
  const rows = await tx.named('specs.open_points.texts')<TextRow>`
    select id, kind, title, markdown, revision::float8 as revision from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(wanted)}::uuid[]) and deleted_at is null`
  return wanted.flatMap((id) => rows.filter((r) => r.id === id))
}

/** What the agent may rewrite: the places that still rest on the point, but for the designs. */
const toChange = async (tx: OrgTx, pointId: string) => (await placesOn(tx, pointId)).filter((p) => !p.changed && !isDesign(p.kind))

/** What `onResult` needs from the time the prompt was made. */
interface JobPlaces {
  point: OpenPointRow
  documents: TextRow[]
  places: ChangePlace[]
  /** The anchors that rest on the point, by the document's place in the list. */
  anchors: string[][]
  finished: Array<{ id: string; key: string; title: string }>
}

const pointIdOf = (result: Record<string, unknown> | null) => reportOf(result).pointId ?? null

export const pointChangesKind: AgentJobKind = {
  kind: POINT_CHANGES_KIND,
  automatable: false,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
    // only `startChanges` creates it (SAG-01's create route does not list the kind)
    if (!input.openPoint) throw invalid('body.kind', 'is not a kind of agent job')
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
    const point = await readPoint(tx, input.projectId, input.openPoint)
    if (!point || point.state !== 'wrong') throw invalidTarget('point_not_wrong', 'Only an assumption that was wrong changes something.')
    const places = await toChange(tx, point.id)
    if (places.length === 0) throw invalidTarget('nothing_rests', 'No requirement rests on this assumption any more.')
    const documents = await textsOf(tx, places.map((p) => p.documentId))
    return {
      specId: null,
      documentId: null,
      target: null,
      baseVersions: documents.slice(0, 20).map((d) => ({ documentId: d.id, revision: d.revision })),
      result: { kind: POINT_CHANGES_KIND, pointId: point.id, counts: { places: places.length } } satisfies PointChangesReport,
    }
  },

  async buildRequest(tx, job) {
    const pointId = pointIdOf(job.result)
    const [row] = pointId ? await tx.named('specs.open_points.of_job')<{ number: number }>`select number from open_points where org_id = ${tx.orgId} and id = ${pointId} and project_id = ${job.projectId}` : []
    const point = row ? await readPoint(tx, job.projectId, row.number) : null
    if (!point || point.state !== 'wrong') throw new AgentJobTargetGone('point_not_wrong')
    const resting = await toChange(tx, point.id)
    const documents = await textsOf(tx, resting.map((p) => p.documentId))
    const anchors = documents.map((d) => resting.filter((p) => p.documentId === d.id).map((p) => p.anchor))
    const places = fittingPlaces(documents.flatMap((d, i) => changePlacesOf(i, d, anchors[i]!)))
    if (places.length === 0) throw new AgentJobTargetGone('nothing_rests')
    const items = await itemsOn(tx, resting)
    const finished = items.filter((i) => i.category === 'done').slice(0, POINT_CHANGES_LIMITS.items)
    // a follow-up of an earlier job that somebody added is one of them: the agent is not to propose it again
    const planned = items.filter((i) => i.category !== 'done').slice(0, POINT_CHANGES_LIMITS.items)
    const prompt = buildPointChangesPrompt({
      point: { key: openPointKey(point.number), title: point.title, assumed: point.assumed, ifWrong: point.ifWrong, holds: point.decision ?? '', reason: point.reason },
      documents,
      places,
      finished,
      planned,
    })
    const context: JobPlaces = { point, documents, places, anchors, finished: finished.map(({ id, key, title }) => ({ id, key, title })) }
    return { prompt, context, noFiles: true }
  },

  async onResult(env, job, result, raw) {
    const c = raw as JobPlaces
    const answer = parsePointChanges(result.reply, c)
    if (!answer) return { error: 'no_verdict', detail: 'no_point_changes_block' }
    if (env.openPoints && !openPointsOn(env.openPoints, job.orgId, job.requestedBy ?? undefined)) return { error: 'feature_disabled', status: 'canceled' }
    // opened again, or confirmed after all, while the agent worked: nothing it wrote holds
    const now = await env.db.withOrg(job.orgId, (tx) => readPoint(tx, job.projectId, c.point.number), { name: 'specs.open_points.changes_point' })
    if (now?.state !== 'wrong' || now.changesJobId !== job.id) return { error: 'canceled', status: 'canceled' }

    let made = 0
    let skipped = 0
    const documents: NonNullable<PointChangesReport['documents']> = []
    for (const [d, document] of c.documents.entries()) {
      const changes = answer.places.flatMap(({ place, text }) => (c.places[place]!.document === d ? [{ place: c.places[place]!, text }] : []))
      if (changes.length === 0) continue
      const reply = applyPlaceChanges(document.markdown, changes)
      const plan = planSuggestions({ base: document.markdown, reply, kind: document.kind })
      const rests = outcomeSources(c, d, changes.map((change) => change.place), reply)
      await withdrawEarlier(env, job, c.point.id, document.id, rests.map((r) => r.anchor.id))
      const { of } = sourcesByPart(rests, plan.suggestions.map((s) => s.markdown), document.kind)
      const { outcome } = await writeBlockSuggestions(env, job, result, document.id, { ...plan, suggestions: plan.suggestions.map((s, i) => ({ ...s, ...(of(i) ? { sources: of(i)! } : {}) })) })
      made += outcome.suggestionCount ?? 0
      skipped += outcome.skippedCount ?? 0
      if (outcome.suggestionCount) documents.push({ documentId: document.id, suggestions: outcome.suggestionCount })
      // one document that takes no suggestions leaves the others to do
      if ('error' in outcome) env.logger.warn('What a wrong assumption changes was suggested in part', { event: 'specs.open_points.changes_stopped', org_id: job.orgId, job_id: job.id, error_code: outcome.error })
    }
    const items = new Map(c.finished.map((f) => [f.key, f]))
    const followUps: PointFollowUp[] = answer.followUps.map((f) => ({ itemId: items.get(f.item)!.id, itemKey: f.item, title: f.title, purpose: f.purpose, createdKey: null }))
    await saveReport(env, job, (r) => ({ ...r, documents, followUps, counts: { ...reportOf(r).counts, changed: answer.places.length, suggestions: made, follow_ups: followUps.length } }))
    return { suggestionCount: made, skippedCount: skipped }
  },
}

/** What earlier jobs of this point suggested for the same person, still waits and is about no other place than these. */
async function withdrawEarlier(env: AgentJobsEnv, job: Pick<AgentJobRow, 'id' | 'orgId' | 'projectId' | 'requestedBy'>, pointId: string, documentId: string, anchors: readonly string[]): Promise<void> {
  const userId = job.requestedBy
  if (!userId) return
  const waiting = await env.db.withOrg(
    job.orgId,
    (tx) => tx.named('specs.open_points.changes_waiting')<{ id: string }>`
      select s.id from spec_suggestions s
        join agent_jobs j on j.org_id = s.org_id and j.project_id = ${job.projectId} and j.id::text = s.source_ref->>'agentRunId' and j.kind = ${POINT_CHANGES_KIND} and j.result->>'pointId' = ${pointId}
      where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'pending' and s.source = 'agent' and s.author_user_id = ${userId} and j.id <> ${job.id}
        and not exists (select 1 from requirement_sources r where r.org_id = s.org_id and r.suggestion_id = s.id and r.anchor <> all(${textArray(anchors)}::text[]))
      order by s.created_at, s.id`,
    { userId, name: 'specs.open_points.changes_waiting' },
  )
  for (const { id } of waiting) {
    try {
      await withdrawSuggestion(env.suggestions, { userId, source: 'agent', sourceRef: `agent-job:${job.id}`, sourceDetails: { agentRunId: job.id } }, job.orgId, id)
    } catch (err) {
      // somebody decided it in this moment
      if (!(err instanceof ApiError && ['already_decided', 'suggestion_outdated', 'not_found'].includes(err.code))) throw err
    }
  }
}

/**
 * What holds, as the source of each place that the agent wrote again. A place that it left as it is keeps the assumption,
 * also when it stands in the same suggestion as one that changes (the lines of a list are one block).
 */
function outcomeSources(c: JobPlaces, document: number, changed: readonly ChangePlace[], reply: string): SourceOfText[] {
  const { kind, markdown } = c.documents[document]!
  const before = new Map(sourceAnchorsOf(markdown, kind).map((a) => [a.id, a.line]))
  const isChanged = (id: string) => changed.some((p) => p.anchor === id || (p.line <= (before.get(id) ?? 0) && before.get(id)! <= p.endLine))
  const after = sourceAnchorsOf(reply, kind)
  const checked = { ...statementOf(c.point), refId: c.point.id }
  return c.anchors[document]!.flatMap((id) => {
    const anchor = isChanged(id) ? resolveSourceAnchor(id, after) : null
    return anchor ? [{ anchor, checked }] : []
  })
}

let registered = false
/** Registers the kind (once per process). */
export function registerPointChangesKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(pointChangesKind)
}

// ── the page ────────────────────────────────────────────────────────────────

interface JobView {
  id: string
  status: AgentJobStatus
  errorCode: string | null
  suggestions: number
  skipped: number
  result: Record<string, unknown> | null
  by: string | null
  byName: string | null
  at: Date
}

async function jobOf(tx: OrgTx, point: Pick<OpenPointRow, 'changesJobId'>): Promise<JobView | null> {
  if (!point.changesJobId) return null
  const [row] = await tx.named('specs.open_points.changes_job')<JobView>`
    select j.id, j.status, j.error_code as "errorCode", j.suggestion_count as suggestions, j.skipped_count as skipped, j.result, j.requested_by as "by", (select u.display_name from users u where u.id = j.requested_by) as "byName", j.created_at as at
    from agent_jobs j where j.org_id = ${tx.orgId} and j.id = ${point.changesJobId}`
  return row ?? null
}

/** Everything that rests on a point, with the newest job that writes what it changes. */
export async function restsOnPoint(tx: OrgTx, point: OpenPointRow): Promise<RestsOnPoint> {
  const resting = await restsOn(tx, point.id)
  const job = await jobOf(tx, point)
  if (!job) return { ...resting, job: null }
  const report = reportOf(job.result)
  const documents = await pointDocuments(tx, (report.documents ?? []).map((d) => d.documentId))
  const json = (d: OpenPointDocument): OpenPointDocument => ({ id: d.id, kind: d.kind, name: d.name, title: d.title, specSlug: d.specSlug, specTitle: d.specTitle })
  return {
    ...resting,
    job: {
      id: job.id,
      status: job.status,
      errorCode: job.errorCode,
      suggestions: job.suggestions,
      skipped: job.skipped,
      documents: (report.documents ?? []).flatMap((d) => (documents.has(d.documentId) ? [{ document: json(documents.get(d.documentId)!), suggestions: d.suggestions }] : [])).slice(0, 50),
      followUps: report.followUps ?? [],
      by: job.by,
      byName: job.byName?.slice(0, 200) ?? null,
      at: new Date(job.at).toISOString(),
    },
  }
}

/** Starts the job that writes what a wrong assumption changes. 409 `job_running` while one is at work. */
export async function startChanges(tx: OrgTx, env: OpenPointsEnv, jobs: AgentJobsEnv, reader: SourceReader, projectId: string, number: number): Promise<RestsOnPoint> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  if (!(await rightsOn(tx, reader, projectId)).edit) throw new ApiError('forbidden')
  const point = await lockedPoint(tx, reader, projectId, number)
  const running = await jobOf(tx, point)
  if (running && !isFinalAgentJobStatus(running.status)) throw new ApiError('job_running', 'The agent writes these changes already.', { details: { jobId: running.id } })
  const job = await createAgentJobWith(jobs, tx, { projectId, kind: POINT_CHANGES_KIND, openPoint: number, requestedBy: reader.userId, source: 'person' })
  await tx.named('specs.open_points.changes_started')`update open_points set changes_job_id = ${job.id} where org_id = ${tx.orgId} and id = ${point.id}`
  return restsOnPoint(tx, { ...point, changesJobId: job.id })
}

/** Makes the work item that the agent proposed for a finished one; the second press answers the one that is there. */
export async function createFollowUp(tx: OrgTx, env: OpenPointsEnv, items: WorkItemsContext, reader: SourceReader, actor: SpecsChangeActor & WorkItemActor, projectId: string, number: number, itemId: string): Promise<PointFollowUp> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  // the item takes its number from the project, which is held before the point's page (`holdPages`)
  await lockProject(tx, projectId)
  // the point's row keeps a second press waiting
  const point = await lockedPoint(tx, reader, projectId, number)
  const job = await jobOf(tx, point)
  const report = reportOf(job?.result ?? null)
  const found = report.followUps?.find((f) => f.itemId === itemId)
  if (!job || !found) throw new ApiError('not_found')
  if (found.createdKey) return found
  const [of] = await tx.named('specs.open_points.follow_up_of')<{ specId: string | null; requirementIds: string[] }>`
    select w.spec_id as "specId", w.requirement_ids::text[] as "requirementIds" from work_items w left join specs s on s.org_id = w.org_id and s.id = w.spec_id
    where w.org_id = ${tx.orgId} and w.id = ${itemId} and w.project_id = ${projectId} and (w.spec_id is null or s.deleted_at is null)`
  const about = of?.specId ? { specId: of.specId, ...(of.requirementIds.length > 0 ? { requirementIds: of.requirementIds } : {}) } : {}
  const made = await createWorkItem(tx, items, actor, projectId, { title: found.title, description: { purpose: found.purpose || null }, ...about } as never)
  const done: PointFollowUp = { ...found, createdKey: `${made.projectKey}-${made.number}` }
  await tx.named('specs.open_points.follow_up_made')`
    update agent_jobs set result = ${{ ...job.result, followUps: report.followUps!.map((f) => (f.itemId === itemId ? done : f)) }}::jsonb where org_id = ${tx.orgId} and id = ${job.id}`
  return done
}
