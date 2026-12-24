/**
 * `propose_test_links` (DBR-7): which rule of a feature document a test case checks, for the cases that came from another tool
 * and that nothing says it of (`list_test_cases` with `noRule`). Each link is a row in state `proposed`: it counts nowhere until
 * a person accepts it on the page Tests of the project. One that a person declined is refused, so that it does not come back.
 *
 * Only from an Ask the agent answer (chat-only), in the chat's project, with the token's `specs.document.suggest` (a proposal)
 * and by a person who may write the project's test cases, as for a rule they link themselves. The case and the rule are looked
 * up in the project. The reason goes into the row, never into a log line or an audit entry. Kill switch
 * `specs.test_case_rules`, and `specs.tests` with it.
 */
import { TEST_CASE_RULES_FLAG } from '../../testing/rule-tests.ts'
import { proposeRuleLinks, waitingRuleLinks, type RuleLinkResult } from '../../testing/rules.ts'
import type { SpecsMcpTestLinkWhy } from '@nexgile/platform-client/mcp-tools'
import { mayOnTests } from '../../testing/authz.ts'
import { testRulesOn } from '../../testing/rule-routes.ts'
import type { TestsEnv } from '../../testing/service.ts'
import { SpecsForbidden } from '../../specs/authz.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { requireTests } from './list-test-cases.ts'
import { authorizeAction, inOrg, projectUrl } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

/** What the tool answers while `specs.test_case_rules` is off. */
export const TEST_LINKS_OFF = 'Links between test cases and rules are turned off for now in this organisation: put them into your answer instead.'
const FORBIDDEN = 'Only people who may write the test cases of this project say which rules they check: put what you found in your answer instead.'

export const testLinksToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  testRulesOn(deps.app.flags, orgId, ctx.principal.userId) && deps.app.flags.isEnabled('specs.tests', { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

const WHY: Readonly<Record<SpecsMcpTestLinkWhy, string>> = {
  case_not_found: 'this project has no such test case',
  not_a_feature: 'the document is not a feature document of this project',
  rule_not_found: 'the document has no such rule: read it again, and name the rule by its id or by its whole words',
  rule_repeated: 'the document has this rule more than once',
  declined: 'a person said before that the case does not check this rule: do not propose it again',
  full: 'the case has as many rules as it can have',
}

/** What the tool answers. */
export function testLinksAnswer(results: readonly RuleLinkResult[], waiting: number, url: string) {
  const of = (result: RuleLinkResult['result']) => results.filter((r) => r.result === result).length
  const refused = results.flatMap((r, i) => (r.problem === null ? [] : [{ link: i + 1, why: r.problem }]))
  const text = [
    `${of('added')} proposed${of('exists') > 0 ? `, ${of('exists')} linked or proposed already` : ''}${refused.length > 0 ? `, ${refused.length} refused` : ''}. ${waiting} wait for a person: ${url}`,
    ...refused.map((r) => `- Link ${r.link} is refused: ${WHY[r.why]}.`),
  ]
  return { result: { proposed: of('added'), exists: of('exists'), refused, waiting, url }, text: text.join('\n') }
}

export const proposeTestLinksTool = defineSpecsTool('propose_test_links', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_test_links')
  requireTests(deps, ctx, place.org)
  if (!testLinksToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', TEST_LINKS_OFF, { flag: TEST_CASE_RULES_FLAG })
  const app = deps.app
  const env: TestsEnv = {
    audit: app.auditSink,
    now: app.now,
    onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
  return inOrg(deps, ctx, place.org, 'propose_test_links', async (tx) => {
    try {
      await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: place.projectId })
    } catch (err) {
      if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', FORBIDDEN)
      throw err
    }
    if (!(await mayOnTests(tx, ctx.principal.userId, place.projectId, 'tests.write'))) throw new McpToolFailure('forbidden', FORBIDDEN)
    const named = input.links.map((l) => ({ number: Number(l.case.slice('TC-'.length)), documentId: l.document, rule: l.rule, reason: l.reason }))
    const results = await proposeRuleLinks(tx, env, changeActorOf(ctx), place.projectId, named)
    const [project] = await tx.named('mcp.propose_test_links.project')<{ key: string }>`select key from spec_projects where id = ${place.projectId} and org_id = ${tx.orgId}`
    return testLinksAnswer(results, await waitingRuleLinks(tx, place.projectId), `${projectUrl(deps, place.org.slug, project?.key ?? '')}/tests/links`)
  })
}, { isTried: true })
