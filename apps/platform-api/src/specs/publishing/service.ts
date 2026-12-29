/**
 * SRC-17 (#920): what an Admin of a project chooses (the target, and which specs), and what a spec's page shows of its
 * publication. Each change writes its audit row in its own transaction.
 */
import type { OrgTx } from '@nexgile/db'
import { PUBLISHING_LIMITS, type ProjectPublishing, type ProjectPublishingBody, type PublishSpecBody, type SpecPublication } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { openEditsOf } from './edit-store.ts'
import { countsOf, deletePublishing, forgetYes, limitedSources, markDue, markProjectDue, needAttention, publicationOf, publishingOf, shownPages, stopPublishing, storePublishing, wasApproved } from './store.ts'
import { findTarget, listTargets, targetInProject } from './target-store.ts'

type Verb = 'specs.publishing.project_changed' | 'specs.publishing.asked' | 'specs.publishing.stopped'

async function record<V extends Verb>(tx: OrgTx, audit: AuditSink, caller: ConnectionCaller, action: V, target: { type: 'spec_project' | 'spec'; id: string }, details: AuditDetailsOf<V>): Promise<void> {
  await audit.record(
    {
      action,
      orgId: caller.orgId,
      actor: { type: 'user', id: caller.userId },
      target,
      outcome: 'success',
      details: details as never,
      requestId: caller.meta?.requestId ?? null,
      ip: caller.meta?.ip ?? null,
      userAgent: caller.meta?.userAgent ?? null,
    },
    tx,
  )
}

/** Who looks: whether they may change it, and whether the kill switch is on. */
export interface Viewer {
  manage: boolean
  enabled: boolean
  now: number
}

// ── a project ────────────────────────────────────────────────────────────────

export async function projectPublishing(tx: OrgTx, projectId: string, { manage, enabled, now }: Viewer): Promise<ProjectPublishing> {
  const set = await publishingOf(tx, projectId)
  const targets = await listTargets(tx)
  const target = targets.find((t) => t.id === set?.targetId)
  const counts = target ? await countsOf(tx, projectId, target.id) : { published: 0, toLookAt: 0 }
  return {
    enabled,
    target: target ? targetInProject(target, now) : null,
    specs: set?.specs ?? 'all',
    published: Number(counts.published),
    toLookAt: Number(counts.toLookAt),
    attention: target ? await needAttention(tx, projectId, PUBLISHING_LIMITS.attention) : [],
    targets: manage ? targets.map((t) => targetInProject(t, now)) : [],
    allowed: manage ? ['manage'] : [],
  }
}

export async function setProjectPublishing(tx: OrgTx, audit: AuditSink, caller: ConnectionCaller, projectId: string, body: ProjectPublishingBody, at: Date): Promise<void> {
  // one after the other: the second of two people who choose the same finds it chosen
  await tx.named('specs.publishing.project_lock')`select pg_advisory_xact_lock(hashtextextended(${`publish-project:${projectId}`}, 0))`
  const before = await publishingOf(tx, projectId)
  const targetId = body.targetId === undefined ? (before?.targetId ?? null) : body.targetId
  const specs = body.specs ?? before?.specs ?? 'all'
  if (targetId === null) {
    if (!before) return
    await deletePublishing(tx, projectId)
    await record(tx, audit, caller, 'specs.publishing.project_changed', { type: 'spec_project', id: projectId }, { target_id: null, specs: before.specs, marked: 0 })
    return
  }
  if (!(await findTarget(tx, targetId))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'targetId', message: 'is not a place of this organisation' }] })
  if (before?.targetId === targetId && before.specs === specs && before.timeZone === body.timeZone) return
  await storePublishing(tx, projectId, { targetId, specs, timeZone: body.timeZone, by: caller.userId, at })
  if (before?.targetId !== targetId) await forgetYes(tx, projectId)
  const marked = await markProjectDue(tx, projectId, specs, at)
  await record(tx, audit, caller, 'specs.publishing.project_changed', { type: 'spec_project', id: projectId }, { target_id: targetId, specs, marked })
}

// ── a spec ───────────────────────────────────────────────────────────────────

interface Spec {
  id: string
  projectId: string
}

export async function projectOfSpec(tx: OrgTx, specId: string): Promise<Spec> {
  const [row] = await tx.named('specs.publishing.spec_project')<{ projectId: string }>`select project_id as "projectId" from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
  if (!row) throw new ApiError('not_found')
  return { id: specId, projectId: row.projectId }
}

export async function specPublication(tx: OrgTx, spec: Spec, { manage, enabled, now }: Viewer): Promise<SpecPublication> {
  const set = await publishingOf(tx, spec.projectId)
  const target = set && (await findTarget(tx, set.targetId))
  const allowed: SpecPublication['allowed'] = manage && target ? ['publish'] : []
  const nothing = { problem: null, targetProblem: null, nextTryAt: null, limitedSources: 0, edits: null, publishedAt: null }
  if (!target) return { enabled, target: null, state: 'off', ...nothing, url: null, documents: [], allowed }
  const row = await publicationOf(tx, spec.id)
  const shown = await shownPages(tx, target.id, spec.id)
  const about = { enabled, target: targetInProject(target, now), ...shown, allowed }
  if (!(row?.wanted ?? set.specs === 'all')) return { ...about, state: 'off', ...nothing, publishedAt: row?.publishedAt?.toISOString() ?? null }
  // the approval is there before the job that marks the spec
  if (!row) return { ...about, state: (await wasApproved(tx, spec.id)) ? 'waiting' : 'nothing', ...nothing }
  const open = row.state === 'edited' ? await openEditsOf(tx, target.id, spec.id) : 0
  return {
    ...about,
    // everything was decided, and the job comes by soon
    state: row.state === 'edited' && open === 0 ? 'waiting' : row.state,
    problem: row.problem,
    targetProblem: row.targetProblem,
    nextTryAt: row.state === 'failed' ? (row.dueAt?.toISOString() ?? null) : null,
    limitedSources: row.state === 'asks' ? Number(row.limitedSources) : 0,
    edits: open > 0 && row.dueAt ? { open, until: row.dueAt.toISOString() } : null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
  }
}

const conflict = (reason: 'no_target' | 'nothing_approved' | 'sources_changed', message: string) => new ApiError('conflict', message, { details: { reason } })

/** Marks the spec as due, now and after each approval. */
export async function askForPublication(tx: OrgTx, audit: AuditSink, caller: ConnectionCaller, spec: Spec, body: PublishSpecBody, at: Date, withMarks: boolean): Promise<void> {
  if (!(await publishingOf(tx, spec.projectId))) throw conflict('no_target', 'The project publishes nowhere.')
  if (!(await wasApproved(tx, spec.id))) throw conflict('nothing_approved', 'Nothing of this spec was approved yet.')
  let accepted: string | undefined
  if (body.acceptLimitedSources !== undefined) {
    const now = await limitedSources(tx, spec.id, { withMarks })
    if (now.count !== body.acceptLimitedSources) throw conflict('sources_changed', 'The sources of the spec changed since you looked at them.')
    accepted = now.mark
  }
  await markDue(tx, spec, at, { wanted: true, remake: true, ...(accepted ? { accepted } : {}) })
  await record(tx, audit, caller, 'specs.publishing.asked', { type: 'spec', id: spec.id }, { project_id: spec.projectId, limited_sources: body.acceptLimitedSources ?? 0 })
}

export async function stopPublication(tx: OrgTx, audit: AuditSink, caller: ConnectionCaller, spec: Spec, at: Date): Promise<void> {
  if (await stopPublishing(tx, spec, at)) await record(tx, audit, caller, 'specs.publishing.stopped', { type: 'spec', id: spec.id }, { project_id: spec.projectId })
}
