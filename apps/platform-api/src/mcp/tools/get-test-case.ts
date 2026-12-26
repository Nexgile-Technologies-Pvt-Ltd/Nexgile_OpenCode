/**
 * `get_test_case` (TST-1 step 6): one test case by key (`TC-12`, with its project) or by id, with what an agent needs
 * to run or automate it: description, preconditions, the steps with their expected results, the work items and the
 * acceptance criteria it checks (with their text in the spec now), DBR-7: the rules of features it checks and where it was
 * imported from. Needs `specs:read` and `tests.read` on the case's
 * project, else it is not found; `feature_disabled` while the organisation's `specs.tests` is off. All of it is
 * people's text: the tool's description tells the client to treat it as data. TST-4: a test agent turn reads the cases
 * of its own project only (another project's answers `not_found`).
 */
import { TEST_CASE_KEY_PATTERN } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { mayOnTests } from '../../testing/authz.ts'
import { testRulesOn } from '../../testing/rule-routes.ts'
import { rulesOfCase } from '../../testing/rules.ts'
import { caseJson, readCase } from '../../testing/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolDeps } from './define.ts'
import { originLine, originOf, requireTests } from './list-test-cases.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'
import type { SpecsActor } from '../../specs/authz.ts'

/** A live case of a project the person may read the tests of, by id, or null. */
async function visibleCase(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, caseId: string): Promise<{ id: string; projectId: string } | null> {
  const row = await readCase(tx, caseId)
  if (!row) return null
  const project = await findVisibleProject(deps, tx, actor, row.projectId)
  if (!project || !(await mayOnTests(tx, actor.userId, row.projectId, 'tests.read'))) return null
  return { id: row.id, projectId: row.projectId }
}

export const getTestCaseTool = defineSpecsTool('get_test_case', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const key = input.case.toUpperCase()
  const byKey = TEST_CASE_KEY_PATTERN.test(key)
  if (byKey && !input.project) throw new McpToolFailure('invalid_input', `${key} is a key of one project: pass project (its key, such as NEX) too.`)
  const found = byKey
    ? await findOne(deps, ctx, orgs, 'get_test_case', `The test case ${key} of ${input.project}`, async (tx) => {
        const project = await findVisibleProject(deps, tx, ctx.actor, input.project as string)
        if (!project) return null
        const [row] = await tx.named('tests.mcp.case_by_number')<{ id: string }>`
          select id from test_cases where org_id = ${tx.orgId} and project_id = ${project.id} and number = ${Number(key.slice(3))} and deleted_at is null`
        return row ? visibleCase(deps, tx, ctx.actor, row.id) : null
      })
    : await findOne(deps, ctx, orgs, 'get_test_case', `The test case ${input.case}`, (tx) => visibleCase(deps, tx, ctx.actor, input.case))
  requireTests(deps, ctx, found.org)
  // TST-4: a test agent turn reads the cases of its own project only
  if (ctx.testTurn && (found.org.id !== ctx.testTurn.orgId || found.hit.projectId !== ctx.testTurn.projectId)) throw new McpToolFailure('not_found', 'The test case was not found, or you cannot open it.')
  const answer = await inOrg(deps, ctx, found.org, 'get_test_case', async (tx) => {
    const row = await readCase(tx, found.hit.id)
    const project = row ? await findVisibleProject(deps, tx, ctx.actor, row.projectId) : null
    if (!row || !project) throw new McpToolFailure('not_found', 'The test case was not found, or you cannot open it.')
    // DBR-7: the rules it checks, while they are not turned off
    const rules = testRulesOn(deps.app.flags, found.org.id, ctx.principal.userId) ? (await rulesOfCase(tx, row.id, new Date(deps.app.now()))).items : []
    return { project, testCase: await caseJson(tx, row), rules: rules.filter((l) => !l.rule.gone) }
  })
  const c = answer.testCase
  const result = {
    project: answer.project,
    case: {
      id: c.id,
      key: c.key,
      title: c.title,
      status: c.status,
      description: c.description,
      preconditions: c.preconditions,
      steps: c.steps.map((s) => ({ action: s.action, expected: s.expected })),
      defaultAssignee: c.defaultAssignee,
      labels: c.labels.map((l) => l.name),
      workItems: c.workItems.map((w) => ({ key: w.key, title: w.title, status: w.status })),
      criteria: c.criteria.map((x) => ({ ref: x.ref, text: x.text, changed: x.changed })),
      bugs: c.bugs.filter((b) => !b.deleted).map((b) => ({ key: b.key, title: b.title, status: b.status })),
      rules: answer.rules.map((l) => ({ ref: l.rule.ref, text: l.rule.text, document: l.rule.documentId, status: l.status, limit: l.limit, side: l.side, changed: l.changed })),
      origin: originOf(c.origin),
      version: c.version,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      url: `${projectUrl(deps, found.org.slug, answer.project.key)}/tests/cases/${c.number}`,
    },
  }
  const parts = [`# ${c.key} ${c.title}`, `Status: ${c.status}`]
  if (c.origin) parts.push(`Imported from ${originLine(c.origin)}`)
  if (c.preconditions.trim()) parts.push(`## Preconditions\n\n${c.preconditions}`)
  if (c.description.trim()) parts.push(`## Description\n\n${c.description}`)
  parts.push(`## Steps\n\n${c.steps.map((s, i) => `${i + 1}. ${s.action}\n   Expected: ${s.expected}`).join('\n')}`)
  if (c.criteria.length > 0) parts.push(`## Acceptance criteria\n\n${c.criteria.map((x) => `- ${x.ref}${x.text ? `: ${x.text}` : ''}${x.changed ? ' (the criterion had other words when this case was linked to it)' : ''}`).join('\n')}`)
  if (result.case.rules.length > 0) parts.push(`## Rules\n\n${result.case.rules.map((r) => `- ${r.ref ? `${r.ref}: ` : ''}${r.text}${r.side ? ` [${r.side} ${r.limit}]` : ''}${r.changed ? ' (the rule had other words when this case was linked to it)' : ''}${r.status === 'proposed' ? ' (waits for a person)' : ''}`).join('\n')}`)
  if (c.workItems.length > 0) parts.push(`## Work items\n\n${c.workItems.map((w) => `- ${w.key} ${w.title} (${w.status})`).join('\n')}`)
  if (result.case.bugs.length > 0) parts.push(`## Guards against bugs\n\n${result.case.bugs.map((b) => `- ${b.key} ${b.title} (${b.status})`).join('\n')}`)
  return { result, text: parts.join('\n\n') }
})
