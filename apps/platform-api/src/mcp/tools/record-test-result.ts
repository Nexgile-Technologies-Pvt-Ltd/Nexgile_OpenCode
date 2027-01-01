/**
 * `record_test_result` (TST-4 step 2): the test agent records the result of the one execution its turn runs, through
 * TST-3's `updateTestExecution`, as the person who started the agent run with source `agent` (`recorded_source`
 * `agent`, the run page's "Agent" mark).
 *
 * - Only a test agent turn's token lists and calls it (`testOnly`, client-tools.ts and test-turn.ts): no chat turn, no
 *   other client. It needs `specs:write` (the turn's token has it) and `tests.write` on the execution's project.
 * - `checkTestTurnWrite` refuses (`forbidden`) another execution's id, any call once the agent run stopped or moved on,
 *   and every call while `specs.tests_agent` is off. `feature_disabled` while the organisation's `specs.tests` is off.
 * - Result pass, fail, blocked, skipped or invalid; a comment is required unless pass (`invalid_input`, rule
 *   `required`), at most 10,000 characters, and refused when it looks like it holds a credential (`secret_found`,
 *   naming the rule, never the value): a test account's password must never reach a result. Nor does one that the case itself
 *   says (testing/case-secrets.ts).
 * - A result that somebody else recorded while the turn ran stays (`forbidden`): the agent never takes the place of a person's word.
 * - `evidence` names the turn's files (`recording.webm`, `recording-2.gif`, …) to attach (none named: the runner's own
 *   recording); the platform stores them after the turn ends (testing/agent-run.ts), with the final screenshot, as the
 *   execution's evidence.
 * - Recording again in the same turn replaces the result and the comment (the last call counts); a retry with the
 *   same `requestId` records nothing new (idempotency.ts).
 * - The audit and activity rows carry ids, the result and counts, never the comment.
 */
import { resultNeedsComment, type TestResult } from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import type { Action } from '../../authz/actions.ts'
import { scopesCover } from '../../authz/scopes.ts'
import { ApiError } from '../../http/errors.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { repeatsSecretOfCase } from '../../testing/case-secrets.ts'
import { readExecution } from '../../testing/run-store.ts'
import { updateTestExecution } from '../../testing/runs.ts'
import type { TestsEnv } from '../../testing/service.ts'
import { McpToolFailure } from '../errors.ts'
import { checkTestTurnWrite, testTurnOf, testTurnStart, turnRecorded } from '../test-turn.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { requireTests } from './list-test-cases.ts'

const codePoints = (s: string): number => [...s].length

/** TST-3's service context for a call (the routes' `testsEnv`, with the call's log). */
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

/** The refusals of TST-3's service as tool errors the agent can act on. */
function toolFailureOf(err: unknown): McpToolFailure | null {
  if (!(err instanceof ApiError)) return null
  const details = (err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? err.details : {}) as Record<string, unknown>
  if (err.code === 'comment_required') return new McpToolFailure('invalid_input', 'Say what happened: every result but pass needs a comment (Expected, Actual, Environment, Evidence).', { field: 'comment', rule: 'required' })
  if (err.code === 'invalid_test_run') {
    const field = String(details.field ?? 'comment').replace(/^body\./, '')
    return new McpToolFailure('invalid_input', `${field} is not accepted: ${String(details.rule ?? 'invalid')}.`, { field, rule: details.rule ?? 'invalid', ...(details.max ? { max: details.max } : {}) })
  }
  if (err.code === 'run_completed') return new McpToolFailure('forbidden', 'This test run has ended: its results are locked. Stop here.')
  if (err.code === 'forbidden') return new McpToolFailure('forbidden', `${err.message} Stop here; a person records this execution.`)
  return null
}

export const recordTestResultTool = defineSpecsTool('record_test_result', async (deps, input, ctx) => {
  if (!scopesCover(ctx.principal.scopes, 'tests.write' as Action)) throw new McpToolFailure('forbidden', 'This sign-in does not allow changes.')
  const turn = testTurnOf(ctx)
  if (!turn) throw new McpToolFailure('forbidden', 'record_test_result is the test agent\'s, in a turn of Run with agent.')
  await checkTestTurnWrite(deps, ctx, input.execution)
  const org = { id: turn.orgId }
  requireTests(deps, ctx, org)
  const result = input.result as TestResult
  const comment = (input.comment ?? '').trim()
  if (resultNeedsComment(result) && comment === '') {
    throw new McpToolFailure('invalid_input', `A ${result} result needs a comment: say what was expected, what happened, the environment and the evidence.`, { field: 'comment', rule: 'required' })
  }
  if (codePoints(comment) > 10_000) throw new McpToolFailure('invalid_input', 'comment is not accepted: at most 10000 characters.', { field: 'comment', rule: 'max_chars', max: 10_000 })
  const secret = comment ? findSecretsInContent(comment)[0] : undefined
  if (secret) {
    throw new McpToolFailure('secret_found', `The comment looks like it holds a credential (${secret.label}), so nothing was recorded: describe the sign-in by the account's fill name, never its value.`, { rule: secret.rule })
  }
  const evidence = [...new Set(input.evidence ?? [])]
  const recorded = await deps.app.db.withOrg(
    turn.orgId,
    async (tx) => {
      const row = await readExecution(tx, turn.executionId, { forUpdate: true })
      if (!row || row.runId !== turn.testRunId) throw new McpToolFailure('not_found', 'The execution was not found: its run may have been deleted. Stop here.')
      if (!(await mayOnTests(tx, ctx.actor.userId, row.projectId, 'tests.write'))) throw new McpToolFailure('forbidden', 'You cannot record results in this project any more: it needs the Editor role or above. Stop here.')
      if (repeatsSecretOfCase(row, [comment])) {
        throw new McpToolFailure('secret_found', 'The comment repeats a password that stands in the case, so nothing was recorded: say that the case holds one, and where, never its value.', { rule: 'secret.of-case' })
      }
      if (row.result !== 'untested' && !(row.recordedSource === 'agent' && (await turnRecorded(tx, turn)))) {
        throw new McpToolFailure('forbidden', `${row.recordedByName ?? 'Somebody'} recorded ${row.result} for this execution while you were on it, and that stays. Stop here.`)
      }
      const manage = await mayOnTests(tx, ctx.actor.userId, row.projectId, 'tests.manage')
      try {
        const out = await updateTestExecution(tx, testsEnvOf(deps, ctx), { ...ctx.actor, meta: ctx.meta }, row.id, { version: row.version, result, comment, ...(await testTurnStart(tx, turn)) }, { manage })
        // what the platform attaches after the turn (the agent run's turn state, read by testing/agent-run.ts)
        await tx.named('mcp.record_test_result.turn')`
          update test_agent_runs set turn_recorded = true, turn_evidence = ${`{${evidence.join(',')}}`}::text[], updated_at = now()
          where org_id = ${tx.orgId} and id = ${turn.agentRunId} and status = 'running' and current_execution_id = ${row.id}`
        return { id: out.id, result: out.result }
      } catch (err) {
        throw toolFailureOf(err) ?? err
      }
    },
    { userId: ctx.principal.userId, name: 'mcp.record_test_result' },
  )
  ctx.scope.orgId = turn.orgId
  ctx.scope.projectId = turn.projectId
  const attached = evidence.length > 0 ? ` The files ${evidence.join(', ')} and the final screenshot are attached when this turn ends.` : " The turn's recording and the final screenshot are attached when this turn ends."
  return {
    result: { execution: { id: recorded.id, result: recorded.result, recordedSource: 'agent' as const }, evidence },
    text: `Recorded **${recorded.result}** for this execution.${attached} Stop here: the turn is done.`,
  }
})
