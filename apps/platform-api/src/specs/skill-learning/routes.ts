/**
 * LRN-4 and LRN-5: the routes of the proposals of **Improve our skills** and of what its runs read
 * (`packages/platform-client/src/schemas/specs-skill-proposals.ts`).
 *
 * Everybody who sees the project's skills reads its proposals (`specs.document.read` on the project); a person with a role on a part of it, a
 * guest and anybody of another organisation gets 404. Whoever may change a skill's text decides about one and tries it (`specs.document.edit`);
 * what accepting one needs beyond that is checked with the proposal (deciding.ts: a new automation is for the person it is for). Who may
 * comment recommends one. What a run read is read like the automation itself (`automations.read`). The kill switch `specs.skill_learning` stops
 * the runs, not the reading and deciding.
 */
import type { SPECS_SKILL_PROPOSAL_ROUTES } from '@nexgile/platform-client'
import { automationResource } from '../../automations/authz.ts'
import { AUTOMATION_READS, envOf as automationsEnv, found } from '../../automations/routes.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configuredAgentJobsEnv, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { versionsEnv } from '../versions/routes.ts'
import { acceptProposal, recommendProposal, rejectProposal, sendProposal, takeBack, type Asked, type DecidingEnv } from './deciding.ts'
import { listProposals, proposalJson, proposalReader } from './proposals.ts'
import { learningReads } from './runs.ts'
import { registerSkillTryKind, startTry, tryView } from './tries.ts'

type Where = { orgId: string; projectId: string; proposalId: string }

export function skillProposalHandlers(deps: AppDeps): Handlers<typeof SPECS_SKILL_PROPOSAL_ROUTES> {
  registerSkillTryKind()
  let own: AgentJobsEnv | null = null
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  const jobs = (): AgentJobsEnv => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))
  const envOf = (ctx: RequestContext): DecidingEnv => ({
    db: deps.db,
    audit: deps.auditSink,
    now: deps.now,
    versions: versionsEnv(deps),
    specs: specsContext(deps, ctx),
    automations: automationsEnv(deps, ctx),
    notifier: deps.notifier,
  })
  const asked = (ctx: RequestContext, { orgId, projectId, proposalId }: Where): Asked => ({ orgId, projectId, id: proposalId, actor: actorOf(ctx) })
  const readerOf = (ctx: RequestContext, projectId: string) => proposalReader(orgScope(ctx).tx, projectId, actorOf(ctx).userId, new Date(deps.now()))
  const read = async (ctx: RequestContext, { projectId, proposalId }: Where) => proposalJson(orgScope(ctx).tx, projectId, proposalId, await readerOf(ctx, projectId))
  /** After a change that ran in transactions of its own. */
  const readAgain = ({ orgId, projectId, id, actor }: Asked) =>
    deps.db.withOrg(orgId, async (tx) => proposalJson(tx, projectId, id, await proposalReader(tx, projectId, actor.userId, new Date(deps.now()))), { userId: actor.userId, name: 'specs.skill_proposals.read_back' })

  return {
    'specs.skillProposals.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return listProposals(orgScope(ctx).tx, params.projectId, query, await readerOf(ctx, params.projectId))
      },
    },

    'specs.skillProposals.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return read(ctx, params)
      },
    },

    'specs.skillProposals.accept': {
      // a change of a skill runs in transactions of its own around SPC-06's restore, as an update of a built-in skill does
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const a = asked(ctx, params)
        await acceptProposal(envOf(ctx), a, body.revision)
        return readAgain(a)
      },
    },

    'specs.skillProposals.goBack': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const a = asked(ctx, params)
        await takeBack(envOf(ctx), a)
        return readAgain(a)
      },
    },

    'specs.skillProposals.reject': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await rejectProposal(orgScope(ctx).tx, envOf(ctx), asked(ctx, params), body.reason ?? null)
        return read(ctx, params)
      },
    },

    'specs.skillProposals.recommend': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await recommendProposal(orgScope(ctx).tx, envOf(ctx), asked(ctx, params), body.recommend)
        return read(ctx, params)
      },
    },

    'specs.skillProposals.send': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await sendProposal(orgScope(ctx).tx, envOf(ctx), asked(ctx, params))
        return read(ctx, params)
      },
    },

    'specs.skillProposals.tried': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return tryView(orgScope(ctx).tx, jobs(), params.projectId, params.proposalId, actorOf(ctx).userId)
      },
    },

    'specs.skillProposals.try': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await startTry(tx, { audit: deps.auditSink, jobs: jobs() }, asked(ctx, params))
        return tryView(tx, jobs(), params.projectId, params.proposalId, actorOf(ctx).userId)
      },
    },

    'specs.automations.reads': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const row = await found(ctx, params.automationId)
        return learningReads(orgScope(ctx).tx, row.id, query)
      },
    },
  }
}
