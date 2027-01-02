/**
 * The agent job routes (SAG-01 steps 4 and 11) and the `spec_agent_job` resolver (a job's project).
 *
 * - `specs.agentJobs.create` (`specs.document.edit` on the project; 30 an hour per person, the same number as
 *   `SPECS_AGENT_PERSON_JOBS_PER_HOUR`; `Idempotency-Key` under PLT-13's rule): `createAgentJob` in the route's
 *   transaction, answered 202 `{ job }`.
 * - `specs.agentJobs.get` and `.list` (`specs.project.view`; 120 a minute, as a panel polls every 2 seconds).
 * - `specs.agentJobs.cancel` (`specs.project.view` to see it; the person who asked or an Admin may cancel; 30 a
 *   minute): the job ends `canceled` in its own transaction, then the runner is told to stop its turn.
 * - `specs.agentJobs.readiness` (ACC-2; `specs.project.view`; 120 a minute): whether the project's agent has an AI
 *   connection it can use (`readiness.ts`), with `canFix` for owners and admins (`secret.org.manage`).
 * Audit rows are the module's own (`specs.agent_job.*`, written with the change by `recordSpecsEvent`).
 */
import type { AgentJobKindName, SPECS_AGENT_JOB_ROUTES } from '@nexgile/platform-client'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { viewerOf } from '../../company-map/viewer.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { mayManageOrgAi, specsResolver, type SpecsAction } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, traceProject } from '../http.ts'
import { reportFor } from '../map-words/report.ts'
import { guestAgentUse } from '../agent-chat/guest-limit.ts'
import { cancelJobAndStop } from './cancel.ts'
import { registerDocumentJobKinds } from './document-kinds.ts'
import { registerAgentCheckKinds } from './kinds/index.ts'
import { registerFeatureUpdateKind } from './kinds/feature-update.ts'
import { registerRequirementFormKind } from './kinds/requirement-form.ts'
import { agentJobsEnvOf } from './env.ts'
import { defaultHasNoPrice } from '../../modules/ai-settings/model-words.ts'
import { chatWordsOn, refuseWord } from '../agent-chat/models.ts'
import { agentReadiness } from './readiness.ts'
import { registerStatusProposalResolver } from './status-proposal-handlers.ts'
import { configuredAgentJobsEnv, createAgentJobWith, type AgentJobsEnv } from './service.ts'
import { type AgentJobRow, jobJson, listJobs, readJob, type ListJobsQuery } from './store.ts'

/** The route's permission by kind (SAG-01's draft and refine edit the document). */
export const AGENT_JOB_ACTIONS = {
  draft: 'document.edit',
  refine: 'document.edit',
  analyze_requirements: 'document.suggest',
  check_against_code: 'workItem.write',
  // DOC-1.2: suggestions on the feature document, a project document
  feature_update: 'document.edit',
  requirement_form: 'document.edit',
} as const satisfies Record<AgentJobKindName, SpecsAction>

/** Step 11's route rules. */
export const AGENT_JOB_CREATES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
export const AGENT_JOB_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
export const AGENT_JOB_CANCELS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

/** The `spec_agent_job` resolver: a job's project (its document's project; jobs of a purged project are gone with it). */
export function registerAgentJobResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  // SAG-08: a status proposal resolves to its job's project
  registerStatusProposalResolver(registry)
  if (registry.get('spec_agent_job')) return
  registry.register(
    specsResolver('spec_agent_job', async (tx, id) => {
      const rows = await tx.named('specs.authz.agent_job')<{ projectId: string }>`select project_id as "projectId" from agent_jobs where id = ${id} and org_id = ${tx.orgId}`
      return rows[0] ? { projectId: rows[0].projectId } : null
    }),
  )
}

export const agentJobResource = (i: { params: { orgId: string; jobId: string } }): ResourceRef => ({ type: 'spec_agent_job', id: i.params.jobId, orgId: i.params.orgId })

export function agentJobHandlers(deps: AppDeps): Handlers<typeof SPECS_AGENT_JOB_ROUTES> {
  registerDocumentJobKinds()
  registerAgentCheckKinds()
  registerFeatureUpdateKind()
  registerRequirementFormKind()
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  let own: AgentJobsEnv | null = null
  const envOf = (): AgentJobsEnv => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))
  /** USE-5: what a report says of the company map is there for whoever may see the entry. */
  const readBy = async (ctx: RequestContext, job: AgentJobRow): Promise<AgentJobRow> => {
    const { tx, orgId, projectGuest } = orgScope(ctx)
    const viewer = projectGuest || !deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }) ? null : viewerOf(ctx)
    return { ...job, result: await reportFor(tx, viewer, deps.now(), job.result) }
  }
  return {
    'specs.agentJobs.create': {
      // SAG-08: an analysis needs suggest on the document, a check work item write; each kind checks its target again
      authz: { action: (i) => `specs.${AGENT_JOB_ACTIONS[i.body.kind]}` as const, orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: AGENT_JOB_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        // TIM-2: who names no word gets Recommended, as in a chat
        const wordsOn = chatWordsOn(envOf().flagEnabled, { orgId: params.orgId, userId: actor.userId })
        refuseWord(wordsOn, body.model)
        const job = await createAgentJobWith(envOf(), orgScope(ctx).tx, {
          projectId: params.projectId,
          kind: body.kind,
          ...(body.target ? { target: body.target } : {}),
          ...(body.specId ? { specId: body.specId } : {}),
          ...(body.documentId ? { documentId: body.documentId } : {}),
          ...(body.instruction !== undefined ? { instruction: body.instruction } : {}),
          ...(body.selection ? { selection: body.selection } : {}),
          ...(body.sources ? { sources: body.sources } : {}),
          ...(body.workItemIds ? { workItemIds: body.workItemIds } : {}),
          ...(wordsOn ? { model: body.model ?? 'recommended' } : {}),
          requestedBy: actor.userId,
          source: 'person',
          ...(actor.meta ? { meta: actor.meta } : {}),
        })
        return { job: jobJson(await readBy(ctx, job), { withResult: true }) }
      },
    },

    'specs.agentJobs.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: AGENT_JOB_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        try {
          const page = await listJobs(orgScope(ctx).tx, params.projectId, query as ListJobsQuery)
          return { jobs: page.jobs.map((j) => jobJson(j)), next: page.next }
        } catch (err) {
          if (err instanceof RangeError) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
          throw err
        }
      },
    },

    'specs.agentJobs.readiness': {
      // ACC-2: anyone who sees the project learns whether its agent can work; owners and admins also see why it fails
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: AGENT_JOB_READS,
      audit: null,
      async handle(ctx, { params }) {
        const scope = orgScope(ctx)
        const actor = actorOf(ctx)
        // SGN-10: a guest learns whether they may ask, and nothing of how the organisation connects its AI
        const guest = scope.projectGuest ? await guestAgentUse(scope.tx, actor.userId, deps.now()) : null
        if (guest?.allowed === 0) return { ready: false, reason: 'guests_off' as const, canFix: false, connection: null }
        const answer = await agentReadiness(scope.tx, params.projectId, {
          flagOn: envOf().flagEnabled('specs.agent_drafting', { orgId: params.orgId, userId: actor.userId }),
          canFix: mayManageOrgAi(scope.standing),
          // ACC-5: Nexgile's own model counts when the platform offers it
          hosted: envOf().hostedModel ?? null,
        })
        if (guest) return { ready: answer.ready, reason: answer.reason, canFix: false, connection: null }
        return answer.ready && answer.connection && (await defaultHasNoPrice(scope.tx)) ? { ...answer, withoutPrice: true as const } : answer
      },
    },

    'specs.agentJobs.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentJobResource },
      rateLimit: AGENT_JOB_READS,
      audit: null,
      async handle(ctx, { params }) {
        const job = await readJob(orgScope(ctx).tx, params.jobId)
        if (!job) throw new ApiError('not_found')
        traceProject(ctx, job.projectId)
        return { job: jobJson(await readBy(ctx, job), { withResult: true }) }
      },
    },

    'specs.agentJobs.cancel': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentJobResource, transaction: 'authz-only' },
      rateLimit: AGENT_JOB_CANCELS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const env = envOf()
        const actor = actorOf(ctx)
        const job = await cancelJobAndStop(env, params.orgId, params.jobId, { userId: actor.userId, ...(actor.meta ? { meta: actor.meta } : {}) })
        traceProject(ctx, job.projectId)
        return { job: jobJson(job) }
      },
    },
  }
}
