/**
 * DOC-1.2: a finished spec brings the features it changes up to date (decision SD-1). A spec is finished when every
 * phase of its flow is approved and every one of its work items is Done or Canceled, one Done at least
 * (`specFinished`, DOC-1.1).
 *
 * - The finish: the `features.finish` subscriber of the spec's activity (`onSpecsActivity`: a work item made, changed,
 *   cancelled, restored or deleted; a phase approved, reopened or changed; the spec changed or restored) works out
 *   whether the spec is finished now, under the spec's row lock (`noteSpecProgress`). When it turns finished,
 *   `specs.finished_at` is set and `specs.finish_count` gets the next number, and one PLT-02 job `specs.feature_update`
 *   is queued per live feature the spec changes, with the dedupe key `feature-update:<spec>:<feature>:<finish>`: the
 *   same finish never updates a feature twice, and a spec reopened and finished again updates them again (a new
 *   number). When it is no longer finished, `finished_at` goes back to null. The link says what the finish did
 *   (`update_state` `queued`). The subscriber reads the spec as it is when its job runs (seconds after the change), so
 *   a spec reopened and finished again before then counts as one finish; jobs run late or twice change nothing.
 * - The update (`runFeatureUpdate`, the `specs.feature_update` job): with `specs.feature_updates` or
 *   `specs.agent_drafting` off, or nobody to run it as, the link records `not_updated` with the reason
 *   (`turned_off`, `feature_disabled`, `no_person`) and no agent job runs. Otherwise a `feature_update` agent job is
 *   made (kinds/feature-update.ts) as the person whose change finished the spec (the spec's author for a change of
 *   GitHub's), `source: 'automation'` without an automation: SAG-01's per-person hourly rate does not count it; the
 *   job's cost cap, the organisation's daily cost and job limits do. A refusal of the pipeline is recorded as the
 *   reason (`cost_limit`, `jobs_limit`, `forbidden`, `document_approved`, `document_too_large`, `target_gone`); while
 *   someone's job on the feature still runs, the update waits (two minutes, up to six attempts, then `job_running`).
 *   A job that was made is `started`; its own status says the rest (the changes list, features.ts).
 * - DPH-1: with `specs.full_depth` on, the requirements of the spec go to the feature first, word for word, as suggestions that
 *   need no agent (finished-requirements.ts). So they are there as well when the agent is turned off, or may not start.
 * - IMP-3: with `specs.rule_states` on, the finish makes the spec's changes of rules land that its features say already
 *   (`finishRuleChanges`), and a reopened spec takes its landings back (`reopenRuleChanges`; feature-rules.ts).
 * - MAP-4: the design of the spec goes on into the designs of its features and of the parts it touches (feature-designs/finish.ts).
 * - Nothing here changes a document: the agent's answer becomes suggestions of source `agent` that a person accepts or
 *   rejects. Payloads, log lines and link rows hold ids, numbers and codes only.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { specFinished, type FinishItemStatus, type FinishWorkflow } from '@nexgile/spec-model/features'
import { ApiError } from '../http/errors.ts'
import { RetryJobAt, type JobContext, type JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { onSpecsActivity, type SpecsActivityEntry } from './activity.ts'
import { FEATURE_UPDATE_KIND, registerFeatureUpdateKind } from './agent-jobs/kinds/feature-update.ts'
import { DAILY_COST_LIMIT_KEY } from './agent-jobs/limits.ts'
import { createAgentJobWith, type AgentJobsEnv } from './agent-jobs/service.ts'
import { queueDesignUpdates } from './feature-designs/finish.ts'
import { suggestFinishedRequirements } from './finished-requirements.ts'
import { finishRuleChanges, reopenRuleChanges } from './feature-rules.ts'
import { IS_ITS_RETIREMENT } from './retirement/store.ts'
import { ofToday } from './past-work/today.ts'

export const FEATURE_UPDATE_JOB = 'specs.feature_update'
export const FEATURE_FINISH_SUBSCRIBER = 'features.finish'

/** The activity that can finish a spec, or reopen one. */
export const FEATURE_FINISH_VERBS = [
  'specs.work_item.created',
  'specs.work_item.updated',
  'specs.work_item.canceled',
  'specs.work_item.restored',
  'specs.work_item.deleted',
  'specs.phase.approved',
  'specs.phase.reopened',
  'specs.phase.approval_withdrawn',
  'specs.phase.created',
  'specs.phase.deleted',
  'specs.phase.updated',
  'specs.spec.updated',
  'specs.spec.restored',
  'specs.spec.restored_to',
] as const

/** Attempts of one feature's update: a job of someone else's that still runs on the feature holds it back, up to the last. */
export const FEATURE_UPDATE_MAX_ATTEMPTS = 6
/** How long an update waits for such a job before it tries again. */
export const FEATURE_UPDATE_RETRY_MS = 2 * 60_000

/** Why a finished spec did not update a feature (`spec_feature_links.update_reason`). */
export type FeatureUpdateReason =
  | 'turned_off'
  | 'feature_disabled'
  | 'no_person'
  | 'spec_reopened'
  | 'spec_deleted'
  | 'feature_deleted'
  | 'cost_limit'
  | 'jobs_limit'
  | 'forbidden'
  | 'document_approved'
  | 'document_too_large'
  | 'target_gone'
  | 'job_running'
  | 'could_not_start'

export interface FeatureUpdatesEnv {
  db: Db
  logger: Logger
  /** `specs.feature_updates` (DOC-1.2's kill switch), `specs.agent_drafting`, IMP-3's `specs.rule_states` and DPH-1's `specs.full_depth`, per organisation and person. */
  flagEnabled: (key: 'specs.feature_updates' | 'specs.agent_drafting' | 'specs.rule_states' | 'specs.full_depth', ctx: { orgId: string; userId?: string }) => boolean
  /** SAG-01's environment (main.ts configures it); without it an update is tried again later. */
  jobs: () => AgentJobsEnv | null
  now: () => number
}

/** Jobs are enqueued only in the transaction of the finish, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('feature updates are enqueued in the transaction of the finish only')
    },
  }),
)

// ── the finish ──────────────────────────────────────────────────────────────

interface SpecFinishRow {
  id: string
  projectId: string
  workflow: FinishWorkflow
  deletedAt: Date | null
  finishedAt: Date | null
  finishCount: number
  createdBy: string | null
}

/** What `noteSpecProgress` found: the spec just finished (its number, the features and the designs queued), was reopened, or neither. */
export type FinishOutcome = { kind: 'finished'; finish: number; features: number; designs: number } | { kind: 'reopened' } | { kind: 'unchanged' }

/**
 * Work out, under the spec's row lock, whether the spec is finished now, and record the change: a new finish gets the
 * next number and queues one `specs.feature_update` job per live feature the spec changes (as `by`, else the spec's
 * author); a spec no longer finished gets `finished_at` null. A deleted spec, or one whose state did not change,
 * changes nothing. Safe to run any number of times (the dedupe key and the lock).
 */
export async function noteSpecProgress(tx: OrgTx, specId: string, by: string | null, at: Date, opts: { ruleStates?: boolean } = {}): Promise<FinishOutcome> {
  const [spec] = await tx.named('specs.features.finish_lock')<SpecFinishRow>`
    select id, project_id as "projectId", workflow, deleted_at as "deletedAt", finished_at as "finishedAt", finish_count as "finishCount",
           created_by as "createdBy"
    from specs where org_id = ${tx.orgId} and id = ${specId} for no key update`
  if (!spec || spec.deletedAt) return { kind: 'unchanged' }
  const [items] = await tx.named('specs.features.finish_items')<{ statuses: FinishItemStatus[] }>`
    select coalesce(array_agg(distinct status), '{}') as statuses from work_items where org_id = ${tx.orgId} and spec_id = ${spec.id} and ${ofToday(tx, 'work_items')}`
  const finished = specFinished(spec.workflow, (items?.statuses ?? []).map((status) => ({ status })))
  if (finished === (spec.finishedAt !== null)) return { kind: 'unchanged' }
  if (!finished) {
    await tx.named('specs.features.reopened')`update specs set finished_at = null where org_id = ${tx.orgId} and id = ${spec.id}`
    if (opts.ruleStates) await reopenRuleChanges(tx, spec.id, at)
    return { kind: 'reopened' }
  }
  const finish = spec.finishCount + 1
  await tx.named('specs.features.finished')`update specs set finished_at = ${at}, finish_count = ${finish} where org_id = ${tx.orgId} and id = ${spec.id}`
  if (opts.ruleStates) await finishRuleChanges(tx, spec.id, at)
  const links = await tx.named('specs.features.update_queued')<{ documentId: string }>`
    update spec_feature_links l
    set update_finish = ${finish}, update_state = 'queued', update_reason = null, update_job_id = null, update_at = ${at}
    from spec_documents d
    where l.org_id = ${tx.orgId} and l.spec_id = ${spec.id}
      and d.org_id = l.org_id and d.id = l.document_id and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null
      and not ${IS_ITS_RETIREMENT(tx, tx.fragment`l.document_id`, spec.id)}
    returning l.document_id as "documentId"`
  const requestedBy = by ?? spec.createdBy
  for (const { documentId } of links) {
    await IN_TX.enqueue(
      {
        kind: FEATURE_UPDATE_JOB,
        payload: { specId: spec.id, documentId, finish, ...(requestedBy ? { requestedBy } : {}) },
        dedupeKey: `feature-update:${spec.id}:${documentId}:${finish}`,
        maxAttempts: FEATURE_UPDATE_MAX_ATTEMPTS,
      },
      tx,
    )
  }
  const designs = await queueDesignUpdates(tx, IN_TX, spec, finish, requestedBy, at)
  return { kind: 'finished', finish, features: links.length, designs }
}

/** The subscriber: the spec of an activity row (none for a work item without a spec) is looked at again. */
export async function onFinishActivity(env: Pick<FeatureUpdatesEnv, 'db' | 'logger' | 'now' | 'flagEnabled'>, entry: SpecsActivityEntry): Promise<FinishOutcome> {
  const specId = entry.specId ?? null
  if (!specId) return { kind: 'unchanged' }
  // A change of a work item's title or labels cannot finish a spec; its status, its spec or its removal can
  if (entry.verb === 'specs.work_item.updated') {
    const fields = (entry.data as { fields?: unknown } | null)?.fields
    if (Array.isArray(fields) && !fields.some((f) => f === 'status' || f === 'spec')) return { kind: 'unchanged' }
  }
  const outcome = await env.db.withOrg(entry.orgId, (tx) => noteSpecProgress(tx, specId, entry.actorUserId ?? null, new Date(env.now()), { ruleStates: env.flagEnabled('specs.rule_states', { orgId: entry.orgId }) }), { name: 'specs.features.finish' })
  if (outcome.kind === 'finished') {
    env.logger.info('A spec was finished: the features it changes are brought up to date', {
      event: 'specs.spec.finished',
      org_id: entry.orgId,
      spec_id: specId,
      finish: outcome.finish,
      features: outcome.features,
      designs: outcome.designs,
    })
  }
  return outcome
}

// ── the update of one feature ───────────────────────────────────────────────

interface UpdatePayload {
  specId: string
  documentId: string
  finish: number
  requestedBy: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function payloadOf(p: Record<string, unknown>): UpdatePayload | null {
  const { specId, documentId, finish, requestedBy } = p
  if (typeof specId !== 'string' || !UUID.test(specId) || typeof documentId !== 'string' || !UUID.test(documentId)) return null
  if (typeof finish !== 'number' || !Number.isInteger(finish) || finish < 1) return null
  if (requestedBy !== undefined && (typeof requestedBy !== 'string' || !UUID.test(requestedBy))) return null
  return { specId, documentId, finish, requestedBy: (requestedBy as string | undefined) ?? null }
}

/** The reason a refusal of SAG-01's pipeline is recorded with. */
export function reasonOfRefusal(err: ApiError): FeatureUpdateReason {
  switch (err.code) {
    case 'feature_disabled':
      return 'feature_disabled'
    case 'quota_exceeded':
      return (err.details as { limitKey?: unknown } | undefined)?.limitKey === DAILY_COST_LIMIT_KEY ? 'cost_limit' : 'jobs_limit'
    case 'forbidden':
      return 'forbidden'
    case 'phase_approved':
      return 'document_approved'
    case 'document_too_large':
      return 'document_too_large'
    case 'invalid_target':
    case 'not_found':
      return 'target_gone'
    case 'job_running':
      return 'job_running'
    default:
      return 'could_not_start'
  }
}

/** Records that the finish `finish` did not update the feature (only while the link still waits for that finish). */
async function notUpdated(tx: OrgTx, p: UpdatePayload, reason: FeatureUpdateReason, at: Date): Promise<void> {
  await tx.named('specs.features.not_updated')`
    update spec_feature_links set update_state = 'not_updated', update_reason = ${reason}, update_job_id = null, update_at = ${at}
    where org_id = ${tx.orgId} and spec_id = ${p.specId} and document_id = ${p.documentId} and update_finish = ${p.finish} and update_state = 'queued'`
}

class Refused extends Error {
  constructor(readonly cause: ApiError) {
    super(`feature update refused: ${cause.code}`)
  }
}

export type UpdateResult = { kind: 'started'; jobId: string } | { kind: 'not_updated'; reason: FeatureUpdateReason } | { kind: 'skipped' }

/**
 * The `specs.feature_update` job: the agent job that brings one feature up to date with one finish of a spec, or the
 * reason none runs. A link that no longer waits for this finish (a newer one, or one already done) is left as it is.
 */
export async function runFeatureUpdate(env: FeatureUpdatesEnv, orgId: string, raw: Record<string, unknown>, job: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<UpdateResult> {
  const p = payloadOf(raw)
  if (!p) throw new Error(`${FEATURE_UPDATE_JOB} needs payload.specId, .documentId and .finish`)
  const jobs = env.jobs()
  if (!jobs) throw new Error(`${FEATURE_UPDATE_JOB}: agent jobs are not configured in this process`)
  const at = () => new Date(env.now())
  await bringRequirements(env, jobs, orgId, p)
  let result: UpdateResult
  try {
    result = await env.db.withOrg(
      orgId,
      async (tx): Promise<UpdateResult> => {
        const [link] = await tx.named('specs.features.update_lock')<{ updateFinish: number | null; updateState: string | null }>`
          select update_finish as "updateFinish", update_state as "updateState" from spec_feature_links
          where org_id = ${tx.orgId} and spec_id = ${p.specId} and document_id = ${p.documentId} for update`
        if (!link || link.updateFinish !== p.finish || link.updateState !== 'queued') return { kind: 'skipped' }
        const [spec] = await tx.named('specs.features.update_spec')<{ projectId: string; deletedAt: Date | null; finishedAt: Date | null; finishCount: number }>`
          select project_id as "projectId", deleted_at as "deletedAt", finished_at as "finishedAt", finish_count as "finishCount"
          from specs where org_id = ${tx.orgId} and id = ${p.specId}`
        const why = async (reason: FeatureUpdateReason): Promise<UpdateResult> => {
          await notUpdated(tx, p, reason, at())
          return { kind: 'not_updated', reason }
        }
        if (!spec || spec.deletedAt) return why('spec_deleted')
        const [doc] = await tx.named('specs.features.update_document')<{ id: string }>`
          select id from spec_documents where org_id = ${tx.orgId} and id = ${p.documentId} and kind = 'feature' and deleted_at is null and retired_at is null`
        if (!doc) return why('feature_deleted')
        if (!spec.finishedAt || spec.finishCount !== p.finish) return why('spec_reopened')
        if (!env.flagEnabled('specs.feature_updates', { orgId })) return why('turned_off')
        if (!p.requestedBy) return why('no_person')
        if (!env.flagEnabled('specs.agent_drafting', { orgId, userId: p.requestedBy })) return why('feature_disabled')
        let made: { id: string }
        try {
          made = await createAgentJobWith(jobs, tx, { projectId: spec.projectId, kind: FEATURE_UPDATE_KIND, specId: p.specId, documentId: p.documentId, requestedBy: p.requestedBy, source: 'automation' })
        } catch (err) {
          // the transaction rolls back (a refusal may come after a write), and the reason is recorded in a new one
          if (err instanceof ApiError) throw new Refused(err)
          throw err
        }
        await tx.named('specs.features.update_started')`
          update spec_feature_links set update_state = 'started', update_reason = null, update_job_id = ${made.id}, update_at = ${at()}
          where org_id = ${tx.orgId} and spec_id = ${p.specId} and document_id = ${p.documentId}`
        return { kind: 'started', jobId: made.id }
      },
      { name: 'specs.features.update', ...(p.requestedBy ? { userId: p.requestedBy } : {}) },
    )
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.cause)
    // someone's job on the feature still runs: wait for it, then try again (the last attempt records the reason)
    if (reason === 'job_running' && job.attempt < job.maxAttempts) throw new RetryJobAt(new Date(env.now() + FEATURE_UPDATE_RETRY_MS), 'a job on the feature still runs')
    await env.db.withOrg(orgId, (tx) => notUpdated(tx, p, reason, at()), { name: 'specs.features.update_refused' })
    result = { kind: 'not_updated', reason }
  }
  if (result.kind !== 'skipped') {
    env.logger.info(result.kind === 'started' ? 'A feature update started' : 'A feature was not updated', {
      event: result.kind === 'started' ? 'specs.feature_update.started' : 'specs.feature_update.not_updated',
      org_id: orgId,
      spec_id: p.specId,
      document_id: p.documentId,
      finish: p.finish,
      ...(result.kind === 'started' ? { job_id: result.jobId } : { reason: result.reason }),
    })
  }
  return result
}

/**
 * DPH-1: the spec's requirements on the page of the feature, while the link waits for this finish: the same questions as below,
 * without the ones about the agent. A try that fails is tried again with the job; what it suggested before then stays as it is.
 */
async function bringRequirements(env: FeatureUpdatesEnv, jobs: AgentJobsEnv, orgId: string, p: UpdatePayload): Promise<void> {
  if (!p.requestedBy || !env.flagEnabled('specs.feature_updates', { orgId }) || !env.flagEnabled('specs.full_depth', { orgId, userId: p.requestedBy })) return
  const waits = await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.features.waits_for_finish')<{ one: number }>`
      select 1 as one from spec_feature_links l join specs s on s.org_id = l.org_id and s.id = l.spec_id
      where l.org_id = ${tx.orgId} and l.spec_id = ${p.specId} and l.document_id = ${p.documentId} and l.update_finish = ${p.finish} and l.update_state = 'queued'
        and s.deleted_at is null and s.finished_at is not null and s.finish_count = ${p.finish}`,
    { name: 'specs.features.waits_for_finish' },
  )
  if (waits.length > 0) await suggestFinishedRequirements(jobs, orgId, { specId: p.specId, documentId: p.documentId, userId: p.requestedBy })
}

// ── wiring ──────────────────────────────────────────────────────────────────

let active: FeatureUpdatesEnv | null = null
/** The environment of this process, also for the updates of designs (MAP-4). */
export const featureUpdatesEnv = (): FeatureUpdatesEnv | null => active

/**
 * Registers the agent job kind and the `features.finish` subscriber (API and worker roles: both record the activity
 * that queues the subscriber's job). Returns the function that removes the subscriber (tests; shutdown).
 */
export function startFeatureUpdates(env: FeatureUpdatesEnv): () => void {
  active = env
  registerFeatureUpdateKind()
  const off = onSpecsActivity(FEATURE_FINISH_SUBSCRIBER, FEATURE_FINISH_VERBS, async (entry) => {
    await onFinishActivity(env, entry)
  })
  return () => {
    off()
    if (active === env) active = null
  }
}

/** The worker's `specs.feature_update` (one feature's update of one finish). */
export function registerFeatureUpdateJobs(registry: JobRegistry, envOf: () => FeatureUpdatesEnv | null = featureUpdatesEnv): void {
  if (registry.has(FEATURE_UPDATE_JOB)) return
  registry.register(FEATURE_UPDATE_JOB, {
    samplePayload: { specId: '01a2273d-97a2-7000-9e62-0000000000c1', documentId: '01a2273d-97a2-7000-9e62-0000000000d2', finish: 1, requestedBy: '01a2273d-97a2-7000-9e62-0000000000e3' },
    maxAttempts: FEATURE_UPDATE_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      if (!ctx.orgId) throw new Error(`${FEATURE_UPDATE_JOB} needs the job's organisation`)
      const env = envOf()
      if (!env) throw new Error(`${FEATURE_UPDATE_JOB}: feature updates are not started in this process`)
      await runFeatureUpdate(env, ctx.orgId, payload, ctx)
    },
  })
}
