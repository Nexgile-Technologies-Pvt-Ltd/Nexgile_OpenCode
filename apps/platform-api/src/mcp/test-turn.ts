/**
 * TST-4: what a test agent turn may do through the Specs MCP server.
 *
 * Run with agent (testing/agent-run.ts) runs a test run's executions one turn each in the project's agent workspace.
 * Each turn gets a fresh token of the first-party client `nexgile-specs-agent` for the person who started the agent
 * run, with `specs:read specs:write`, bound to the agent run and the one execution the turn runs
 * (`issueInternalAgentToken`'s `testTurn`, stored with the token). With such a token:
 *
 * - `tools/list` holds the test agent's tools only (`SPECS_TEST_AGENT_TOOLS`: `get_test_case`, `record_test_result`,
 *   `file_bug`), whatever else the client's allow-list holds; any other tool answers `forbidden`.
 * - `record_test_result` (test-only: no other token lists or calls it) and `file_bug` take the turn's execution only:
 *   another execution's id answers `forbidden` with a sentence the agent can pass on, as does any call once the agent
 *   run stopped or moved on to another execution, or while the kill switch `specs.tests_agent` is off for the
 *   organisation and person (`checkTestTurnWrite`).
 * - `get_test_case` reads cases of the turn's project only (another project's answers `not_found`).
 * - What the turn records acts as the person with source `agent` (actor.ts) and the agent run as its reference: the
 *   result's `recorded_source` is `agent`.
 */
import type { OrgTx } from '@nexgile/db'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'
import { McpToolFailure } from './errors.ts'

/** The test agent turn a token was issued for: its agent run, the test run and project, and the one execution. */
export interface TestTurnRef {
  orgId: string
  projectId: string
  agentRunId: string
  testRunId: string
  executionId: string
}

/** The turn of the call: set only for a `nexgile-specs-agent` token bound to a test agent turn (route.ts reads it). */
export function testTurnOf(ctx: Pick<McpToolContext, 'testTurn'>): TestTurnRef | null {
  return ctx.testTurn ?? null
}

/** `sourceRef` of a test agent turn's actor, and the reference its bugs keep (and are counted by). */
/** When the turn of this execution began, as `startedAt` of its result: the time the agent took for it, not that of the record. */
export async function testTurnStart(tx: OrgTx, turn: Pick<TestTurnRef, 'agentRunId' | 'executionId'>): Promise<{ startedAt?: string }> {
  const [row] = await tx.named('tests.agent_turn_start')<{ at: Date | null }>`
    select turn_started_at as at from test_agent_runs where org_id = ${tx.orgId} and id = ${turn.agentRunId} and current_execution_id = ${turn.executionId}`
  return row?.at ? { startedAt: new Date(row.at).toISOString() } : {}
}

/** Whether this turn recorded a result of its own already, which it may replace. */
export async function turnRecorded(tx: OrgTx, turn: Pick<TestTurnRef, 'agentRunId' | 'executionId'>): Promise<boolean> {
  const [row] = await tx.named('tests.agent_turn_recorded')<{ recorded: boolean }>`
    select turn_recorded as recorded from test_agent_runs where org_id = ${tx.orgId} and id = ${turn.agentRunId} and current_execution_id = ${turn.executionId}`
  return row?.recorded === true
}

export const testAgentSourceRef = (turn: Pick<TestTurnRef, 'agentRunId'>): string => `test-agent:${turn.agentRunId}`
export const testTurnBugRef = (turn: Pick<TestTurnRef, 'agentRunId' | 'executionId'>): string => `test-agent:${turn.agentRunId}:${turn.executionId}`

/** What a turn's limits and idempotency are keyed by (as a chat turn's answer id). */
export const testTurnKeyOf = (turn: Pick<TestTurnRef, 'agentRunId' | 'executionId'>): { messageId: string } => ({ messageId: `test-${turn.agentRunId}-${turn.executionId}` })

/** What a call says while the kill switch is off. */
export const TESTS_AGENT_OFF = 'Running test cases with the agent is turned off for this organisation. Stop here; a person runs the case.'

/**
 * The checks before a write of a test agent turn (nothing for any other caller): the kill switch, the turn's own
 * execution, the agent run still running that execution. Throws `forbidden` with a sentence the agent can pass on.
 */
export async function checkTestTurnWrite(deps: McpToolDeps, ctx: McpToolContext, executionId: string): Promise<void> {
  const turn = testTurnOf(ctx)
  if (!turn) return
  if (!deps.app.flags.isEnabled('specs.tests_agent', { orgId: turn.orgId, userId: ctx.principal.userId })) throw new McpToolFailure('forbidden', TESTS_AGENT_OFF)
  if (executionId.toLowerCase() !== turn.executionId) {
    throw new McpToolFailure('forbidden', `This turn runs the execution ${turn.executionId} only: record and file bugs for that execution, never for another one.`)
  }
  const live = await deps.app.db.withOrg(
    turn.orgId,
    async (tx) => {
      const rows = await tx.named('mcp.test_turn.agent_run')<{ status: string; currentExecutionId: string | null }>`
        select status, current_execution_id as "currentExecutionId" from test_agent_runs where org_id = ${tx.orgId} and id = ${turn.agentRunId}`
      return rows[0] ?? null
    },
    { userId: ctx.principal.userId, name: 'mcp.test_turn.agent_run' },
  )
  if (!live || live.status !== 'running' || live.currentExecutionId !== turn.executionId) {
    throw new McpToolFailure('forbidden', 'This agent run has stopped or moved on: nothing more can be recorded from this turn.')
  }
}
