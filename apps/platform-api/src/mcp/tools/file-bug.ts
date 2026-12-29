/**
 * `file_bug` (TST-5 step 5): a bug filed by the agent from an execution of a test run, through bugs.ts's
 * `createTestBug`: it keeps the execution's run, case and evidence files (links to the same files), starts Unresolved,
 * and is reported by the person the agent acts for, with source `agent`. An automation's run never has it
 * (automations/agent-prompt.ts: its policy cannot name it, so its turn does not list it and a call answers Deny).
 *
 * - Only the Ask the agent chat's own client lists and calls it (`agentOnly`, client-tools.ts), and only with a token
 *   that holds `specs:write`: a token bound to a turn while `specs.agent_writes` is on. `checkTurnWrite` then refuses
 *   (`forbidden`) once the answer ended, while `specs.agent_writes` is off, and for an execution outside the chat's
 *   project.
 * - The person needs `tests.write` on the execution's project; an execution they may not read, of a deleted run, or of
 *   another organisation is not found. `feature_disabled` while the organisation's `specs.tests` is off.
 * - At most `TEST_BUG_LIMITS.agentBugsPerTurn` (10) bugs per answer (`limit_reached`), counted by the bug's reference
 *   `agent-chat:<chat id>:<answer id>`; the project's 20,000 holds too. A retry with the same `requestId` files nothing
 *   new (idempotency.ts).
 * - TST-4: a test agent turn's token (test-turn.ts) files bugs for the turn's one execution only: another execution
 *   answers `forbidden`, as does a call once the agent run stopped or moved on, or while `specs.tests_agent` is off. Its
 *   bugs are counted per turn by the reference `test-agent:<agent run id>:<execution id>`, at the same 10.
 * - The tool's audit and activity rows carry ids and keys, never the bug's title or description.
 */
import { testBugKey, TEST_BUG_LIMITS } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { Action } from '../../authz/actions.ts'
import { scopesCover } from '../../authz/scopes.ts'
import { ApiError } from '../../http/errors.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { createTestBug } from '../../testing/bugs.ts'
import { repeatsSecretOfCase } from '../../testing/case-secrets.ts'
import { readExecution, type ExecutionRow } from '../../testing/run-store.ts'
import type { TestsEnv } from '../../testing/service.ts'
import { agentTurnOf, checkTurnWrite } from '../agent-turn.ts'
import { checkTestTurnWrite, testTurnBugRef, testTurnOf } from '../test-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { requireTests } from './list-test-cases.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf, projectUrl } from './lookup.ts'

/** The reference a turn's bugs keep (and are counted by): its chat and its answer. */
export const fileBugRefOf = (turn: { chatId: string; messageId: string }): string => `agent-chat:${turn.chatId}:${turn.messageId}`

/** TST-5's service context for a call (the routes' `testsEnv`, with the call's log). */
function testsEnvOf(deps: McpToolDeps, ctx: McpToolContext): TestsEnv {
  const app = deps.app
  return {
    audit: app.auditSink,
    now: app.now,
    notifier: createSpecsNotifier(app.notifier),
    rateLimits: app.rateLimitStore,
    logger: ctx.log,
    onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
}

/** A live execution of a live run in a project whose tests the person may read, or null. */
async function visibleExecution(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, executionId: string): Promise<{ id: string; projectId: string; projectKey: string; row: ExecutionRow } | null> {
  const row = await readExecution(tx, executionId)
  if (!row) return null
  const project = await findVisibleProject(deps, tx, ctx.actor, row.projectId)
  if (!project || !(await mayOnTests(tx, ctx.actor.userId, row.projectId, 'tests.read'))) return null
  return { id: row.id, projectId: row.projectId, projectKey: project.key, row }
}

export const fileBugTool = defineSpecsTool('file_bug', async (deps, input, ctx) => {
  if (!scopesCover(ctx.principal.scopes, 'tests.write' as Action)) throw new McpToolFailure('forbidden', 'This sign-in does not allow changes: sign the app in again and allow specs:write.')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'file_bug', `The execution ${input.execution}`, (tx) => visibleExecution(deps, tx, ctx, input.execution))
  requireTests(deps, ctx, found.org)
  await checkTurnWrite(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId })
  // TST-4: a test agent turn files bugs for its own execution only, while its agent run runs it
  const testTurn = testTurnOf(ctx)
  if (testTurn && found.org.id !== testTurn.orgId) throw new McpToolFailure('forbidden', `This turn runs the execution ${testTurn.executionId} only: file bugs for that execution, never for another one.`)
  await checkTestTurnWrite(deps, ctx, found.hit.id)
  if (repeatsSecretOfCase(found.hit.row, [input.title, input.description])) {
    throw new McpToolFailure('secret_found', 'The bug repeats a password that stands in the case, so it was not filed: say that the case holds one, and where, never its value.', { rule: 'secret.of-case' })
  }
  const turn = agentTurnOf(ctx)
  const sourceRef = turn ? fileBugRefOf(turn) : testTurn ? testTurnBugRef(testTurn) : undefined
  const out = await inOrg(deps, ctx, found.org, 'file_bug', async (tx) => {
    if (!(await mayOnTests(tx, ctx.actor.userId, found.hit.projectId, 'tests.write'))) throw new McpToolFailure('forbidden', 'You cannot file bugs in this project: it needs the Editor role or above.')
    if (sourceRef) {
      const [{ n }] = (await tx.named('tests.mcp.bugs_of_turn')<{ n: number }>`
        select count(*)::int as n from test_bugs where org_id = ${tx.orgId} and project_id = ${found.hit.projectId} and source_ref = ${sourceRef}`) as [{ n: number }]
      if (n >= TEST_BUG_LIMITS.agentBugsPerTurn) {
        throw new McpToolFailure('limit_reached', `One answer files at most ${TEST_BUG_LIMITS.agentBugsPerTurn} bugs: list the others in your answer for the person to file.`, { limit: 'bugs_per_turn', max: TEST_BUG_LIMITS.agentBugsPerTurn })
      }
    }
    try {
      const bug = await createTestBug(tx, testsEnvOf(deps, ctx), { ...ctx.actor, meta: ctx.meta }, found.hit.projectId, { ...(input.title ? { title: input.title } : {}), description: input.description, executionId: found.hit.id }, { prefix: 'input', ...(sourceRef ? { sourceRef } : {}) })
      return { id: bug.id, number: bug.number, status: bug.status, evidence: bug.evidenceIds.length }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_test_bug') {
        const field = String((err.details as { field?: unknown } | undefined)?.field ?? 'input').replace(/^input\./, '')
        throw new McpToolFailure('invalid_input', `${field} is not accepted: ${String((err.details as { rule?: unknown } | undefined)?.rule ?? 'invalid')}.`, { field })
      }
      if (err instanceof ApiError && err.code === 'limit_reached') throw new McpToolFailure('limit_reached', err.message, err.details as Record<string, unknown> | undefined)
      throw err
    }
  })
  const key = testBugKey(out.number)
  const url = `${projectUrl(deps, found.org.slug, found.hit.projectKey)}/tests/bugs/${out.number}`
  return { result: { bug: { id: out.id, key, status: out.status, evidence: out.evidence, url } }, text: `Bug **${key}** filed in ${found.hit.projectKey}${out.evidence ? ` with ${out.evidence} evidence file${out.evidence === 1 ? '' : 's'}` : ''}: ${url}` }
}, { isTried: true })
