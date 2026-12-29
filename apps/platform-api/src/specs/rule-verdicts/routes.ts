/**
 * OLD-3: the `specs.ruleVerdicts.*` routes (`packages/platform-client/src/schemas/specs-rule-verdicts.ts`). Everyone who reads the
 * project's documents reads what the agents found; who edits them says which words a rule keeps. While the kill switch
 * `specs.rule_verdicts` is off, everything can be read and nothing is decided (the route gate of the registry).
 */
import type { SPECS_RULE_VERDICT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, WRITES } from '../http.ts'
import { ruleVerdictsEnv } from './env.ts'
import { codeOfRule, decideCheck, ruleCheckList, runOfProject } from './read.ts'
import { RULE_VERDICTS_FLAG } from './work.ts'

type R = typeof SPECS_RULE_VERDICT_ROUTES

/** Each asks the Git host. */
const CODE_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

export function ruleVerdictsHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.ruleVerdicts.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params, query }) => {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const project = await findLiveProject(tx, params.projectId)
        if (!project) throw new ApiError('not_found')
        const { allowed } = await allowedSpecsActions(tx, { userId }, project)
        const run = await runOfProject(tx, params.projectId, params.runId)
        return ruleCheckList(tx, run, query, allowed.includes('document.edit') && deps.flags.isEnabled(RULE_VERDICTS_FLAG, { orgId: tx.orgId, userId }))
      },
    },
    // the lines are read at the Git host, outside of the transaction
    'specs.ruleVerdicts.code': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: CODE_READS,
      audit: null,
      handle: (ctx, { params }) => codeOfRule(ruleVerdictsEnv(deps), params.orgId, actorOf(ctx).userId, params),
    },
    // the words go into a document in transactions of their own: this one decides who may
    'specs.ruleVerdicts.decide': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => decideCheck(ruleVerdictsEnv(deps), params.orgId, actorOf(ctx), { ...params, version: body.version }),
    },
  }
}
