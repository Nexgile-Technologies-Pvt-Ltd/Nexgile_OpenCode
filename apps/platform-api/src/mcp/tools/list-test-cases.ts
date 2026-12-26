/**
 * `list_test_cases` (TST-1 step 6): a project's test cases by number, with their title, status, default assignee,
 * labels and number of steps, filtered as the web app's list (words of the title or a key `TC-12`, status, a linked
 * work item, an acceptance criterion, a feature document, DBR-7: cases that no rule is linked to), in pages. A case of another
 * tool has its key, folder and requirements there. RUL-8: with a feature it also names the rules that still need cases
 * (testing/rule-drafts.ts), what waits in the chat counted as there. Needs `specs:read` and `tests.read` on the project (every project
 * role), else the project is not found; `feature_disabled` while the organisation's `specs.tests` is off. Titles are
 * people's text: the tool's description tells the client to treat them as data.
 */
import type { TestCaseOrigin } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { mayOnTests } from '../../testing/authz.ts'
import { draftableFeature, neededList, neededOf } from '../../testing/rule-drafts.ts'
import { RULE_TESTS_FLAG, TEST_CASE_RULES_FLAG } from '../../testing/rule-tests.ts'
import { listCases } from '../../testing/store.ts'
import { agentTurnOf } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'
import type { McpOrganisation } from '../store.ts'

/** `feature_disabled` while the Tests kill switch is off for the organisation. */
export function requireTests(deps: McpToolDeps, ctx: McpToolContext, org: Pick<McpOrganisation, 'id'>): void {
  if (!deps.app.flags.isEnabled('specs.tests', { orgId: org.id, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', 'Tests are turned off for now in this organisation.', { flag: 'specs.tests' })
  }
}

/** DBR-7: where an imported case came from, as the tools say it. */
export const originOf = (origin: TestCaseOrigin | null) => (origin ? { tool: origin.tool, key: origin.key, folder: origin.folder, refs: origin.refs } : null)
/** The same in words. */
export const originLine = (origin: TestCaseOrigin): string => `${origin.tool} ${origin.key}${origin.folder ? `, folder ${origin.folder}` : ''}${origin.refs ? `, linked there to ${origin.refs}` : ''}`
/** RUL-8: `feature_disabled` while test cases for the rules of a feature are off. */
export function requireFeatureTests(deps: McpToolDeps, ctx: McpToolContext, org: Pick<McpOrganisation, 'id'>): void {
  // the cases are linked to the rules, which has its own switch
  const flag = ([RULE_TESTS_FLAG, TEST_CASE_RULES_FLAG] as const).find((key) => !deps.app.flags.isEnabled(key, { orgId: org.id, userId: ctx.principal.userId }))
  if (flag) throw new McpToolFailure('feature_disabled', 'Test cases for the rules of a feature are turned off for now in this organisation.', { flag })
}

export const listTestCasesTool = defineSpecsTool('list_test_cases', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'list_test_cases', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  requireTests(deps, ctx, found.org)
  if (input.feature) requireFeatureTests(deps, ctx, found.org)
  const page = await inOrg(deps, ctx, found.org, 'list_test_cases', async (tx) => {
    if (!(await mayOnTests(tx, ctx.principal.userId, found.hit.id, 'tests.read'))) throw new McpToolFailure('not_found', `The project ${input.project} was not found, or you cannot open it.`)
    const feature = input.feature ? await draftableFeature(tx, found.hit.id, input.feature, new Date()) : null
    if (input.feature && !feature) throw new McpToolFailure('not_found', `The feature document ${input.feature} was not found in ${found.hit.key}, or you cannot open it.`)
    const cases = await listCases(
      tx,
      found.hit.id,
      {
        ...(input.query ? { q: input.query } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.workItem ? { workItem: input.workItem } : {}),
        ...(input.criterion ? { criterion: input.criterion } : {}),
        ...(input.noRule ? { noRule: 'true' as const } : {}),
        ...(feature ? { feature: feature.id } : {}),
        groupBy: 'none',
        limit: input.limit ?? SPECS_MCP_LIMITS.testCasesPageDefault,
        ...(input.cursor ? { cursor: input.cursor } : {}),
      },
      ctx.principal.userId,
    )
    return { ...cases, feature: feature && { title: feature.title, needed: await neededOf(tx, feature, agentTurnOf(ctx)?.chatId ?? null) } }
  })
  const base = `${projectUrl(deps, found.org.slug, found.hit.key)}/tests/cases`
  const result = {
    project: { id: found.hit.id, key: found.hit.key, name: found.hit.name },
    cases: page.items.map((c) => ({
      id: c.id,
      key: c.key,
      title: c.title,
      status: c.status,
      defaultAssignee: c.defaultAssignee,
      labels: c.labels.map((l) => l.name),
      steps: c.stepCount,
      origin: originOf(c.origin),
      url: `${base}/${c.number}`,
    })),
    total: page.total,
    nextCursor: page.nextCursor,
    ...(page.feature ? { needed: page.feature.needed } : {}),
  }
  const lines = result.cases.map((c) => `- **${c.key}** ${c.title} (${c.status}, ${c.steps} step${c.steps === 1 ? '' : 's'})`)
  page.items.forEach((c, i) => c.origin && (lines[i] += `: ${originLine(c.origin)}`))
  const more = page.nextCursor ? `\n${page.total - result.cases.length} more: call again with cursor ${page.nextCursor}.` : ''
  const text = lines.length > 0 ? `Test cases of ${found.hit.key} (${page.total}):\n${lines.join('\n')}${more}` : `${found.hit.key} has no test case that matches.`
  return { result, text: page.feature ? `${text}\n\n${neededList(page.feature.title, page.feature.needed)}` : text }
})
