/**
 * DBR-7: the routes of the rules that test cases check (packages/platform-client/src/schemas/specs-test-rules.ts, rules.ts).
 * Whoever writes the project's test cases links them and decides what the agent proposed. Kill switch `specs.test_case_rules`.
 */
import type { SPECS_TEST_RULE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import type { RequestContext } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import { OWN_AUDIT, READS, traceProject, WRITES } from '../specs/http.ts'
import { allowedTestsActions, testCaseResource, testsProjectResource } from './authz.ts'
import { testsActorOf, testsEnv } from './routes.ts'
import { TEST_CASE_RULES_FLAG } from './rule-tests.ts'
import { decideRuleLinks, findRules, linkRule, ruleLinks, rulesOfCase, unlinkRule } from './rules.ts'

/** Whether the person may use the links now; the agent's tool asks the same. */
export const testRulesOn = (flags: AppDeps['flags'], orgId: string | undefined, userId: string): boolean => flags.isEnabled(TEST_CASE_RULES_FLAG, { ...(orgId ? { orgId } : {}), userId })

export function testRuleHandlers(deps: AppDeps): Handlers<typeof SPECS_TEST_RULE_ROUTES> {
  /** The transaction, the person and the clock, once the switch lets them. */
  const begin = (ctx: RequestContext, orgId: string) => {
    const actor = testsActorOf(ctx)
    if (!testRulesOn(deps.flags, orgId, actor.userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: TEST_CASE_RULES_FLAG } })
    return { tx: orgScope(ctx).tx, actor, at: new Date(deps.now()) }
  }
  return {
    'specs.testCaseRules.list': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const { tx, at } = begin(ctx, params.orgId)
        const allowed = await allowedTestsActions(tx, ctx.principal, params.projectId)
        return { ...(await ruleLinks(tx, params.projectId, query.documentId ?? null, at)), mayDecide: allowed.includes('tests.write') }
      },
    },
    'specs.testCaseRules.decide': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const { tx, actor } = begin(ctx, params.orgId)
        return decideRuleLinks(tx, testsEnv(deps, ctx), actor, params.projectId, body.decision, body.linkIds)
      },
    },
    'specs.testCaseRules.find': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const { tx, at } = begin(ctx, params.orgId)
        return findRules(tx, params.projectId, query.q, at)
      },
    },
    'specs.testCaseRules.ofCase': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testCaseResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, at } = begin(ctx, params.orgId)
        return rulesOfCase(tx, params.caseId, at)
      },
    },
    'specs.testCaseRules.link': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testCaseResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx, actor } = begin(ctx, params.orgId)
        return linkRule(tx, testsEnv(deps, ctx), actor, params.caseId, params.ruleId, body)
      },
    },
    'specs.testCaseRules.unlink': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testCaseResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx, actor } = begin(ctx, params.orgId)
        return unlinkRule(tx, testsEnv(deps, ctx), actor, params.caseId, params.ruleId)
      },
    },
  }
}
