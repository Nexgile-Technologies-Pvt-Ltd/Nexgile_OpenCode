/**
 * MAP-4: the agent works on a design (docs/specs/features.md#how-a-feature-works-inside).
 *
 * - After a finish (`runDesignUpdate`, the `specs.design_update` job): as the update of the feature's own document (`runFeatureUpdate`),
 *   for the person whose change finished the spec, with the same switches (`specs.feature_updates`, `specs.agent_drafting`), refusals and
 *   waiting.
 * - When a person asks (`writeDesigns`): for the features they chose. One without a design gets the document in the same transaction, so
 *   nothing is left behind when the job is refused.
 *
 * One agent job reads every finished spec that is not in the design, also those whose suggestions still wait: two specs that change the
 * same passage become one suggestion, in which the later one holds. A design that nobody has written yet is written from all of them. The
 * project's row is locked while that is decided, so two finishes, or two people, at the same moment start one job.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { WrittenFeatureDesign } from '@nexgile/platform-client'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { FEATURE_DESIGN_LIMITS } from '@nexgile/spec-model/feature-design'
import { ApiError } from '../../http/errors.ts'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../jobs/registry.ts'
import { connectedRepositories } from '../agent-jobs/project-repositories.ts'
import { createAgentJobWith, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { activeJobOfDocument } from '../agent-jobs/store.ts'
import { FEATURE_UPDATE_RETRY_MS, payloadOf, reasonOfRefusal, type FeatureUpdateReason, type FeatureUpdatesEnv, type UpdateResult } from '../feature-updates.ts'
import { draftFeatures } from '../one-page/work.ts'
import { createProjectDoc, lockProject } from '../project-docs.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { DESIGN_UPDATE_JOB, DESIGN_UPDATE_MAX_ATTEMPTS } from './finish.ts'
import { DESIGN_UPDATE_KIND, finishedSpecs, isNotIn, isQueued, isUnwritten, readDesign, writeNotUpdated, writeStarted, type DesignDocument } from './store.ts'

/** What a job of the kind `design_update` is asked for (never taken from a request body). */
export interface DesignUpdateAsked {
  /** The specs it reads: the prompt has them in the order in which they were finished. */
  specIds: readonly string[]
  /** Nobody has written the design yet: from all finished specs and the code. */
  isFirst: boolean
  /** DPH-7: nothing of the feature is built, so its design is proposed from its requirements. */
  isPlanned?: boolean
}

interface AskFor {
  jobs: AgentJobsEnv
  requestedBy: string
  source: 'person' | 'automation'
  at: Date
  meta?: SpecsChangeActor['meta']
  /** `specs.full_depth`: a feature has one page, from whose requirements the first design is written while nothing of it is built. */
  fullDepth?: boolean
}

/** Whether the design is of a feature of which nothing is built, and whose page has requirements. */
async function isWrittenDraft(tx: OrgTx, { projectId, featureId }: DesignDocument): Promise<boolean> {
  if (featureId === null || (await draftFeatures(tx, projectId, [featureId])).size === 0) return false
  const [feature] = await tx.named('specs.feature_designs.requirements')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${featureId}`
  return feature !== undefined && casedRequirementsOf(feature.markdown, 'feature').length > 0
}

/** Starts the job for the design, or null when there is nothing that it could write from. Under the project's lock. */
async function startJob(tx: OrgTx, design: DesignDocument, ask: AskFor): Promise<string | null> {
  const isFirst = design.scope === 'feature' && (await isUnwritten(tx, design))
  const finished = await finishedSpecs(tx, { designIds: [design.id] })
  const open = isFirst ? finished : finished.filter(isNotIn)
  const isPlanned = ask.fullDepth === true && isFirst && open.length === 0 && (await isWrittenDraft(tx, design))
  if (open.length === 0 && !isPlanned && !(isFirst && (await connectedRepositories(tx, design.projectId)).length > 0)) return null
  // the newest ones
  const specIds = open.slice(0, FEATURE_DESIGN_LIMITS.specs).map((spec) => spec.specId)
  const job = await createAgentJobWith(ask.jobs, tx, {
    projectId: design.projectId,
    kind: DESIGN_UPDATE_KIND,
    documentId: design.id,
    designUpdate: { specIds, isFirst, ...(isPlanned ? { isPlanned } : {}) },
    requestedBy: ask.requestedBy,
    source: ask.source,
    ...(ask.meta ? { meta: ask.meta } : {}),
  })
  await writeStarted(tx, { projectId: design.projectId, designId: design.id, jobId: job.id, specs: open, at: ask.at })
  return job.id
}

// ── after a finish ──────────────────────────────────────────────────────────

class Refused extends Error {
  constructor(readonly cause: ApiError) {
    super(`design update refused: ${cause.code}`)
  }
}

/** The `specs.design_update` job: the agent job for one design after one finish, or why none runs. What another job took along is done. */
export async function runDesignUpdate(env: FeatureUpdatesEnv, orgId: string, raw: Record<string, unknown>, job: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<UpdateResult> {
  const p = payloadOf(raw)
  if (!p) throw new Error(`${DESIGN_UPDATE_JOB} needs payload.specId, .documentId and .finish`)
  const jobs = env.jobs()
  if (!jobs) throw new Error(`${DESIGN_UPDATE_JOB}: agent jobs are not configured in this process`)
  const at = () => new Date(env.now())
  const queued = { specId: p.specId, designId: p.documentId, finish: p.finish }
  let result: UpdateResult
  try {
    result = await env.db.withOrg(
      orgId,
      async (tx): Promise<UpdateResult> => {
        const [spec] = await tx.named('specs.feature_designs.update_spec')<{ projectId: string; isDeleted: boolean; isFinished: boolean }>`
          select project_id as "projectId", deleted_at is not null as "isDeleted", finished_at is not null and finish_count = ${p.finish} as "isFinished" from specs where org_id = ${tx.orgId} and id = ${p.specId}`
        if (!spec) return { kind: 'skipped' }
        await lockProject(tx, spec.projectId)
        if (!(await isQueued(tx, queued))) return { kind: 'skipped' }
        const why = async (reason: FeatureUpdateReason): Promise<UpdateResult> => {
          await writeNotUpdated(tx, { ...queued, reason, at: at() })
          return { kind: 'not_updated', reason }
        }
        if (spec.isDeleted) return why('spec_deleted')
        const design = await readDesign(tx, p.documentId)
        if (!design) return why('target_gone')
        if (!spec.isFinished) return why('spec_reopened')
        if (!env.flagEnabled('specs.feature_updates', { orgId })) return why('turned_off')
        if (!p.requestedBy) return why('no_person')
        if (!env.flagEnabled('specs.agent_drafting', { orgId, userId: p.requestedBy })) return why('feature_disabled')
        try {
          const jobId = await startJob(tx, design, { jobs, requestedBy: p.requestedBy, source: 'automation', at: at() })
          return jobId ? { kind: 'started', jobId } : await why('target_gone')
        } catch (err) {
          // the transaction rolls back (a refusal may come after a write), and the reason is recorded in a new one
          if (err instanceof ApiError) throw new Refused(err)
          throw err
        }
      },
      { name: 'specs.feature_designs.update', ...(p.requestedBy ? { userId: p.requestedBy } : {}) },
    )
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.cause)
    // a job on the design still runs: wait for it, then try again (the last attempt records the reason)
    if (reason === 'job_running' && job.attempt < job.maxAttempts) throw new RetryJobAt(new Date(env.now() + FEATURE_UPDATE_RETRY_MS), 'a job on the design still runs')
    await env.db.withOrg(orgId, (tx) => writeNotUpdated(tx, { ...queued, reason, at: at() }), { name: 'specs.feature_designs.update_refused' })
    result = { kind: 'not_updated', reason }
  }
  if (result.kind !== 'skipped') {
    env.logger.info(result.kind === 'started' ? 'The update of a design started' : 'A design was not updated', {
      event: result.kind === 'started' ? 'specs.design_update.started' : 'specs.design_update.not_updated',
      org_id: orgId,
      spec_id: p.specId,
      document_id: p.documentId,
      finish: p.finish,
      ...(result.kind === 'started' ? { job_id: result.jobId } : { reason: result.reason }),
    })
  }
  return result
}

/** The worker's `specs.design_update` (one design after one finish). */
export function registerDesignUpdateJobs(registry: JobRegistry, envOf: () => FeatureUpdatesEnv | null): void {
  if (registry.has(DESIGN_UPDATE_JOB)) return
  registry.register(DESIGN_UPDATE_JOB, {
    samplePayload: { specId: '01a2273d-97a2-7000-9e62-0000000000c1', documentId: '01a2273d-97a2-7000-9e62-0000000000d2', finish: 1, requestedBy: '01a2273d-97a2-7000-9e62-0000000000e3' },
    maxAttempts: DESIGN_UPDATE_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      if (!ctx.orgId) throw new Error(`${DESIGN_UPDATE_JOB} needs the job's organisation`)
      const env = envOf()
      if (!env) throw new Error(`${DESIGN_UPDATE_JOB}: feature updates are not started in this process`)
      await runDesignUpdate(env, ctx.orgId, payload, ctx)
    },
  })
}

// ── when a person asks ──────────────────────────────────────────────────────

export interface WriteDesignsEnv {
  db: Db
  jobs: () => AgentJobsEnv
  specs: SpecsContext
  /** `specs.full_depth` is on for the person. */
  fullDepth?: boolean
}

/** Refusals that are about one design; every other one holds for the next feature as well. */
const OF_ONE_DESIGN: ReadonlySet<string> = new Set(['phase_approved', 'document_too_large', 'job_running', 'name_taken', 'export_path_taken'])

/** A name for the design of a feature that no design document of the project has, deleted ones included. */
export async function freeDesignName(tx: OrgTx, projectId: string, wanted: string): Promise<string> {
  const names = [wanted, ...Array.from({ length: 99 }, (_, i) => `${wanted.slice(0, 60)}-${i + 2}`)]
  const taken = await tx.named('specs.feature_designs.names_taken')<{ name: string }>`
    select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'system_design' and spec_id is null and name = any(${`{${names.join(',')}}`}::text[])`
  const used = new Set(taken.map((row) => row.name))
  return names.find((name) => !used.has(name)) ?? wanted
}

async function writeDesign(tx: OrgTx, env: WriteDesignsEnv, actor: SpecsChangeActor, projectId: string, featureId: string): Promise<WrittenFeatureDesign> {
  await lockProject(tx, projectId)
  const [feature] = await tx.named('specs.feature_designs.feature')<{ name: string; title: string; designId: string | null }>`
    select f.name, f.title, d.id as "designId" from spec_documents f left join spec_documents d on d.org_id = f.org_id and d.design_feature_id = f.id and d.deleted_at is null
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.id = ${featureId} and f.kind = 'feature' and f.deleted_at is null and f.retired_at is null`
  if (!feature) throw new ApiError('not_found')
  const documentId = feature.designId ?? (await createProjectDoc(tx, env.specs, actor, projectId, { kind: 'system_design', scope: 'feature', featureId, name: await freeDesignName(tx, projectId, feature.name), title: feature.title })).id
  const running = await activeJobOfDocument(tx, documentId)
  if (running) return running.kind === DESIGN_UPDATE_KIND ? { featureId, documentId, jobId: running.id, reason: null } : { featureId, documentId, jobId: null, reason: 'job_running' }
  const design = await readDesign(tx, documentId)
  if (!design) throw new ApiError('not_found')
  const jobId = await startJob(tx, design, { jobs: env.jobs(), requestedBy: actor.userId, source: 'person', at: new Date(env.specs.now()), meta: actor.meta, ...(env.fullDepth ? { fullDepth: true } : {}) })
  if (jobId) return { featureId, documentId, jobId, reason: null }
  if (feature.designId && !(await isUnwritten(tx, design))) return { featureId, documentId, jobId: null, reason: 'up_to_date' }
  // DPH-7: a feature of which nothing is built has its requirements to be designed from
  if (env.fullDepth && (await draftFeatures(tx, projectId, [featureId])).size > 0) throw new ApiError('conflict', 'There is nothing to write the design from: the page of the feature has no requirements yet.', { details: { reason: 'no_requirements' } })
  throw new ApiError('conflict', 'There is nothing to write the design from: no finished spec of this feature has a design, and no repository is connected.', { details: { reason: 'nothing_to_write_from' } })
}

/**
 * The agent writes the designs of these features, or brings them up to date. Each feature is its own transaction. A refusal that is about
 * all of them (no AI connection, a limit) is the answer when nothing was started, else the reason of the features that were left; for one
 * feature alone every refusal is the answer.
 */
export async function writeDesigns(env: WriteDesignsEnv, orgId: string, actor: SpecsChangeActor, projectId: string, featureIds: readonly string[]): Promise<WrittenFeatureDesign[]> {
  const chosen = [...new Set(featureIds)]
  const about = { userId: actor.userId, name: 'specs.feature_designs.write' }
  // all of them are there, before any job starts
  await env.db.withOrg(orgId, async (tx) => {
    const found = await tx.named('specs.feature_designs.chosen')`
      select id from spec_documents where org_id = ${orgId} and project_id = ${projectId} and kind = 'feature' and deleted_at is null and retired_at is null and id = any(${`{${chosen.join(',')}}`}::uuid[])`
    if (found.length !== chosen.length) throw new ApiError('not_found')
  }, about)
  const out: WrittenFeatureDesign[] = []
  let refusal: ApiError | null = null
  for (const featureId of chosen) {
    if (refusal) {
      out.push({ featureId, documentId: null, jobId: null, reason: refusal.code.slice(0, 40) })
      continue
    }
    try {
      out.push(await env.db.withOrg(orgId, (tx) => writeDesign(tx, env, actor, projectId, featureId), about))
    } catch (err) {
      if (!(err instanceof ApiError) || chosen.length === 1) throw err
      const reason = (err.details as { reason?: unknown } | undefined)?.reason
      const isNothing = reason === 'nothing_to_write_from' || reason === 'no_requirements'
      const isOfThis = OF_ONE_DESIGN.has(err.code) || err.code === 'not_found' || isNothing
      if (!isOfThis && !out.some((row) => row.jobId !== null)) throw err
      if (!isOfThis) refusal = err
      out.push({ featureId, documentId: null, jobId: null, reason: isNothing ? reason : err.code.slice(0, 40) })
    }
  }
  return out
}
