/**
 * LRN-4: the routes of the proposals of **Improve our skills** and of what its runs read
 * (`packages/platform-client/src/schemas/specs-skill-proposals.ts`).
 *
 * Everybody who sees the project's skills reads its proposals (`specs.document.read` on the project); a person with a role on a part of it, a
 * guest and anybody of another organisation gets 404. Whoever may change a skill's text rejects one (`specs.document.edit`). What a run read
 * is read like the automation itself (`automations.read`). The kill switch `specs.skill_learning` stops the runs, not the reading and deciding.
 */
import type { SPECS_SKILL_PROPOSAL_ROUTES } from '@nexgile/platform-client'
import { automationResource } from '../../automations/authz.ts'
import { AUTOMATION_READS, found } from '../../automations/routes.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { allowedSpecsActions } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, WRITES } from '../http.ts'
import { getProject } from '../store.ts'
import { listProposals, proposalJson, rejectProposal } from './proposals.ts'
import { learningReads } from './runs.ts'

export function skillProposalHandlers(deps: AppDeps): Handlers<typeof SPECS_SKILL_PROPOSAL_ROUTES> {
  /** Whether the caller may decide: they may change the text of the project's skills. */
  const mayDecide = async (ctx: RequestContext, projectId: string): Promise<boolean> => {
    const { tx } = orgScope(ctx)
    const project = await getProject(tx, projectId)
    if (!project) return false
    const { allowed } = await allowedSpecsActions(tx, { userId: actorOf(ctx).userId }, { id: project.id, orgId: project.orgId, visibility: project.visibility })
    return allowed.includes('document.edit')
  }
  const read = async (ctx: RequestContext, projectId: string, id: string) =>
    proposalJson(orgScope(ctx).tx, projectId, id, { userId: actorOf(ctx).userId, canDecide: await mayDecide(ctx, projectId) })

  return {
    'specs.skillProposals.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return listProposals(orgScope(ctx).tx, params.projectId, query, await mayDecide(ctx, params.projectId))
      },
    },

    'specs.skillProposals.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return read(ctx, params.projectId, params.proposalId)
      },
    },

    'specs.skillProposals.reject': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const rejected = await rejectProposal(tx, params.projectId, params.proposalId, actor.userId, body.reason ?? null, new Date(deps.now()))
        if (rejected) {
          await deps.auditSink.record(
            {
              action: 'specs.skill_proposal.rejected',
              orgId: tx.orgId,
              actor: { type: 'user', id: actor.userId },
              target: { type: 'skill_proposal', id: rejected.id },
              outcome: 'success',
              details: { project_id: params.projectId, kind: rejected.kind, with_reason: body.reason !== undefined } as never,
              requestId: actor.meta?.requestId ?? null,
              ip: actor.meta?.ip ?? null,
              userAgent: actor.meta?.userAgent ?? null,
            },
            tx,
          )
        }
        return read(ctx, params.projectId, params.proposalId)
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
