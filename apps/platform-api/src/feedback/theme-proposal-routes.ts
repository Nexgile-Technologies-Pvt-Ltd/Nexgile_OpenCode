/**
 * Suggest themes (SAG-05 step 5): the route that asks an agent to group a project's New feedback, and the routes of
 * the proposals it made (proposals.ts).
 *
 * - `specs.feedback.suggestThemes` (`feedback.triage` on the project; 10 an hour per person, besides SAG-01's per-person
 *   rate, cost caps and daily quota): a `group_feedback` job in the route's transaction (`createAgentJobWith`, no target,
 *   source `person`), answered 202 `{ job }`. 422 `invalid_target` (`no_new_items`) when no item is New without a theme;
 *   the kill switch `specs.agent_drafting` answers 403 `feature_disabled`.
 * - `specs.themeProposals.list` (`feedback.read` on the job; 120 a minute: the panel polls with the job).
 * - `.accept` and `.reject` (`feedback.triage` on the proposal; 120 a minute) and `.acceptAll` (`feedback.triage` on the
 *   job; 30 a minute). They decide in their own transactions (`authz-only`), so a proposal found stale stays stale when
 *   the route answers 409. The kill switch does not stop them: open proposals can still be decided.
 *
 * The job routes resolve `feedback_job` (a `group_feedback` job's project: any other kind of job is not found here),
 * the decisions `feedback_theme_proposal` (a proposal's project, its item's), both in authz.ts. Audit rows are the
 * module's own: SAG-01's `specs.agent_job.requested` for the job, `feedback.proposals_accepted` and
 * `feedback.proposal_rejected` for the decisions, with the theme and item changes' own rows.
 */
import type { SPECS_FEEDBACK_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { cut } from '../modules/identity/store.ts'
import { agentJobsEnvOf } from '../specs/agent-jobs/env.ts'
import { configuredAgentJobsEnv, createAgentJobWith, type AgentJobsEnv } from '../specs/agent-jobs/service.ts'
import { jobJson } from '../specs/agent-jobs/store.ts'
import { actorOf, OWN_AUDIT, traceProject } from '../specs/http.ts'
import { feedbackJobResource, feedbackProjectResource, themeProposalResource } from './authz.ts'
import { GROUP_FEEDBACK_KIND, registerGroupFeedbackKind } from './group-feedback-kind.ts'
import { SUGGEST_THEMES, TRIAGE_WRITES } from './limits.ts'
import { acceptAllThemeProposals, acceptThemeProposal, listThemeProposals, rejectThemeProposal, themeProposalJson, type ProposalsEnv } from './proposals.ts'
import type { FeedbackActor, FeedbackEnv } from './service.ts'

/** Step 10's rules for the proposal routes (the decisions are triage writes; Accept all is heavier). */
export const THEME_PROPOSAL_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
export const THEME_PROPOSALS_ACCEPT_ALL: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

type R = typeof SPECS_FEEDBACK_ROUTES
type ThemeProposalRoutes = 'specs.feedback.suggestThemes' | 'specs.themeProposals.list' | 'specs.themeProposals.accept' | 'specs.themeProposals.reject' | 'specs.themeProposals.acceptAll'

function personOf(ctx: RequestContext): FeedbackActor {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { userId: ctx.principal.userId, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

function feedbackEnvOf(deps: AppDeps, ctx: RequestContext): FeedbackEnv {
  return {
    audit: deps.auditSink,
    now: deps.now,
    requestId: ctx.requestId,
    log: ctx.log,
    onItem: (source) => deps.metrics.feedbackItems.inc({ source }),
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
}

export function themeProposalHandlers(deps: AppDeps): Pick<Handlers<R>, ThemeProposalRoutes> {
  registerGroupFeedbackKind()
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  let own: AgentJobsEnv | null = null
  const jobsEnv = (): AgentJobsEnv => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))
  const proposalsEnv = (ctx: RequestContext): ProposalsEnv => ({ db: deps.db, feedback: feedbackEnvOf(deps, ctx), logger: ctx.log })

  return {
    'specs.feedback.suggestThemes': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: SUGGEST_THEMES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const job = await createAgentJobWith(jobsEnv(), orgScope(ctx).tx, {
          projectId: params.projectId,
          kind: GROUP_FEEDBACK_KIND,
          requestedBy: actor.userId,
          source: 'person',
          ...(actor.meta ? { meta: actor.meta } : {}),
        })
        return { job: jobJson(job, { withResult: true }) }
      },
    },

    'specs.themeProposals.list': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackJobResource },
      rateLimit: THEME_PROPOSAL_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const rows = await listThemeProposals(tx, params.jobId)
        if (rows[0]) traceProject(ctx, rows[0].projectId)
        return { proposals: rows.map(themeProposalJson) }
      },
    },

    'specs.themeProposals.accept': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: themeProposalResource, transaction: 'authz-only' },
      rateLimit: TRIAGE_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const row = await acceptThemeProposal(proposalsEnv(ctx), params.orgId, params.proposalId, personOf(ctx))
        traceProject(ctx, row.projectId)
        return { proposal: themeProposalJson(row) }
      },
    },

    'specs.themeProposals.reject': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: themeProposalResource, transaction: 'authz-only' },
      rateLimit: TRIAGE_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const row = await rejectThemeProposal(proposalsEnv(ctx), params.orgId, params.proposalId, personOf(ctx))
        traceProject(ctx, row.projectId)
        return { proposal: themeProposalJson(row) }
      },
    },

    'specs.themeProposals.acceptAll': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackJobResource, transaction: 'authz-only' },
      rateLimit: THEME_PROPOSALS_ACCEPT_ALL,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const out = await acceptAllThemeProposals(proposalsEnv(ctx), params.orgId, params.jobId, personOf(ctx))
        if (out.proposals[0]) traceProject(ctx, out.proposals[0].projectId)
        return { accepted: out.accepted, proposals: out.proposals.map(themeProposalJson) }
      },
    },
  }
}
