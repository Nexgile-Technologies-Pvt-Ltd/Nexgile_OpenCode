/**
 * The status proposal routes (SAG-08 step 5) and the `spec_status_proposal` resolver (a proposal's project).
 *
 * - `specs.statusProposals.list` (`specs.project.view` on the job; 120 a minute, the panel polls with the job).
 * - `.accept` and `.reject` (`specs.workItem.write` on the proposal; 120 a minute) and `.acceptAll`
 *   (`specs.workItem.write` on the job; 30 a minute). They decide in their own transactions (`authz-only`), so a
 *   proposal found stale stays stale when the route answers 409. The kill switch `specs.agent_drafting` does not stop
 *   them: open proposals can still be decided.
 * Audit rows are the module's own (`specs.status_proposal.*`, written with the change by `recordSpecsEvent`).
 */
import type { SPECS_STATUS_PROPOSAL_ROUTES } from '@nexgile/platform-client'
import { defaultResourceGrants, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { orgScope } from '../../authz/authorize.ts'
import { specsResolver } from '../authz.ts'
import { actorOf, OWN_AUDIT, traceProject } from '../http.ts'
import { workItemsContext } from '../work-items/routes.ts'
import type { RequestContext } from '../../http/context.ts'
import { acceptAllProposals, acceptProposal, listProposals, proposalJson, proposalProjectId, rejectProposal, type ProposalsEnv } from './status-proposals.ts'
import { readJob } from './store.ts'

/** Step 7a's route rules. */
export const PROPOSAL_DECISIONS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
export const PROPOSAL_ACCEPT_ALL: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
export const PROPOSAL_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

/** The `spec_status_proposal` resolver: a proposal's project (its job's). */
export function registerStatusProposalResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_status_proposal')) return
  registry.register(
    specsResolver('spec_status_proposal', async (tx, id) => {
      const projectId = await proposalProjectId(tx, id)
      return projectId ? { projectId } : null
    }),
  )
}

/** A job named by `:jobId` (the `spec_agent_job` resolver of handlers.ts). */
const jobResource = (i: { params: { orgId: string; jobId: string } }): ResourceRef => ({ type: 'spec_agent_job', id: i.params.jobId, orgId: i.params.orgId })

export const proposalResource = (i: { params: { orgId: string; proposalId: string } }): ResourceRef => ({ type: 'spec_status_proposal', id: i.params.proposalId, orgId: i.params.orgId })

function proposalsEnv(deps: AppDeps, ctx: RequestContext): ProposalsEnv {
  return { db: deps.db, workItems: workItemsContext(deps, ctx), metrics: { proposals: deps.metrics.specsStatusProposals }, logger: ctx.log }
}

export function statusProposalHandlers(deps: AppDeps): Handlers<typeof SPECS_STATUS_PROPOSAL_ROUTES> {
  return {
    'specs.statusProposals.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: jobResource },
      rateLimit: PROPOSAL_READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const job = await readJob(tx, params.jobId)
        if (!job) throw new ApiError('not_found')
        traceProject(ctx, job.projectId)
        return { proposals: (await listProposals(tx, params.jobId)).map(proposalJson) }
      },
    },

    'specs.statusProposals.accept': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: proposalResource, transaction: 'authz-only' },
      rateLimit: PROPOSAL_DECISIONS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const row = await acceptProposal(proposalsEnv(deps, ctx), params.orgId, params.proposalId, actorOf(ctx))
        traceProject(ctx, row.projectId)
        return { proposal: proposalJson(row) }
      },
    },

    'specs.statusProposals.reject': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: proposalResource, transaction: 'authz-only' },
      rateLimit: PROPOSAL_DECISIONS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const row = await rejectProposal(proposalsEnv(deps, ctx), params.orgId, params.proposalId, actorOf(ctx))
        traceProject(ctx, row.projectId)
        return { proposal: proposalJson(row) }
      },
    },

    'specs.statusProposals.acceptAll': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: jobResource, transaction: 'authz-only' },
      rateLimit: PROPOSAL_ACCEPT_ALL,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const out = await acceptAllProposals(proposalsEnv(deps, ctx), params.orgId, params.jobId, actorOf(ctx))
        return { accepted: out.accepted, proposals: out.proposals.map(proposalJson) }
      },
    },
  }
}
