/**
 * The routes of the checks of single rules (RUL-3, `SPECS_RULE_CHECK_ROUTES`; docs/specs/rule-checks.md). Who may edit the
 * project's documents sends rules, passes them on and reads the progress; everybody reads and answers their own, with
 * `specs.document.suggest`. While `specs.rule_checks` or `specs.rule_certainty` is off every route answers 403
 * `feature_disabled`; nothing is deleted.
 */
import type { SPECS_RULE_CHECK_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { allowedSpecsActions } from '../authz.ts'
import { codeOwnersOn } from '../code-owners/files.ts'
import { peopleOfDocuments } from '../code-owners/service.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { actorOf, OWN_AUDIT, projectRecordResource, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { ruleSamplesOn } from '../rule-samples/routes.ts'
import { myChecks, progressOf, rulesList, sendableAreas } from './read.ts'
import { answerCheck, passOn, projectOf, requireRuleChecks, ruleChecksEnv, sendRules } from './service.ts'

type R = typeof SPECS_RULE_CHECK_ROUTES

export function ruleCheckHandlers(deps: AppDeps): Handlers<R> {
  const env = () => ruleChecksEnv(deps)
  const now = () => new Date(deps.now())
  /** Who asks, once the switches are on for them. */
  const actorIn = (ctx: RequestContext, params: { orgId: string; projectId: string }) => {
    const actor = actorOf(ctx)
    requireRuleChecks(env(), params.orgId, actor.userId)
    traceProject(ctx, params.projectId)
    return actor
  }
  const edit = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const
  const record = { ...edit, resource: projectRecordResource } as const
  /** The project with its rules read up to their texts. */
  const read = async (ctx: RequestContext, projectId: string) => {
    const { tx } = orgScope(ctx)
    const project = await projectOf(tx, projectId)
    await syncProjectRules(tx, projectId, now())
    return { tx, project }
  }
  return {
    'specs.ruleChecks.progress': {
      authz: record,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const actor = actorIn(ctx, params)
        const { tx, project } = await read(ctx, params.projectId)
        return progressOf(tx, project, actor.userId, query.by)
      },
    },

    'specs.ruleChecks.areas': {
      authz: edit,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        actorIn(ctx, params)
        const { tx, project } = await read(ctx, params.projectId)
        return sendableAreas(tx, project, async (people) => (codeOwnersOn(deps)(params.orgId) ? peopleOfDocuments(deps.db, tx, project, people) : new Map()))
      },
    },

    'specs.ruleChecks.rules': {
      authz: record,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const actor = actorIn(ctx, params)
        const { tx, project } = await read(ctx, params.projectId)
        return rulesList(tx, project, actor.userId, query)
      },
    },

    'specs.ruleChecks.send': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorIn(ctx, params)
        return sendRules(orgScope(ctx).tx, env(), actor, params.projectId, body)
      },
    },

    'specs.ruleChecks.passOn': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorIn(ctx, params)
        return passOn(orgScope(ctx).tx, env(), actor, params.projectId, body)
      },
    },

    'specs.ruleChecks.mine': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const actor = actorIn(ctx, params)
        const { tx, project } = await read(ctx, params.projectId)
        const isOn = ruleSamplesOn(deps, { orgId: params.orgId, userId: actor.userId })
        const mayGrade = isOn && (await allowedSpecsActions(tx, actor, project)).allowed.includes('document.suggest')
        return myChecks(tx, params.projectId, actor.userId, query, { mayGrade, now: now() })
      },
    },

    'specs.ruleChecks.answer': {
      // the correction's suggestion is a change of the live document with transactions of its own
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorIn(ctx, params)
        return answerCheck(env(), ctx.principal, actor, params.orgId, params.projectId, params.checkId, body)
      },
    },
  }
}
