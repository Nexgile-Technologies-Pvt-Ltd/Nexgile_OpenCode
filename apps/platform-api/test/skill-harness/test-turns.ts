/**
 * TST-4.3: the skill harness for a test agent's turns (**Run with agent**), as harness.ts is for a chat: in memory, no
 * database, no runner, no model, no browser.
 *
 * - **The request** of each turn is made by the code a real turn uses (`turnRequest` of `src/testing/agent-run.ts`,
 *   which builds `@nexgile/shared/specs/test-execution-prompt`'s prompt), with the Run tests skill's instructions as
 *   `runTestsInstructions` reads them for a project whose copy is the shipped one. The first turn's message is the
 *   session's `prompt`, each next one its `followUp`, as the runner sends them in the run's kept session.
 * - **The model** is a list of steps per turn the test writes (`SkillModelStep`, harness.ts): each step's calls are
 *   made in order, and a step without calls ends the turn. It sees the message and what each call answered.
 * - **Each call** is checked as the turn's token and the Specs MCP server would: the tool is one a test turn has
 *   (`browser_tool`, and `SPECS_TEST_AGENT_TOOLS`), its input passes the tool's own schema, `record_test_result` and
 *   `file_bug` name the turn's execution (else `forbidden`, as `checkTestTurnWrite` answers), a result other than Pass
 *   has a comment (`invalid_input`, rule `required`), and a comment that holds a credential is refused (`secret_found`,
 *   `findSecretsInContent`, as the tool does). `get_test_case` answers the case by key. `browser_tool` answers the
 *   page the script says it shows; it is not simulated.
 *
 * `testRunOf` turns the turns into the record the rubric's checks score (`SkillRun` with `executions`).
 */
import { resultNeedsComment, type TestResult } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS, type SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { skillInstructionsOf } from '@nexgile/spec-model/skills'
import type { SkillRun, SkillRunAnswer } from '@nexgile/spec-model/skills/rubric-checks'
import { RUN_TESTS_SOURCE, runTestsSkill, type RunTestsScenarioCase } from '@nexgile/spec-model/skills/run-tests'
import { SPECS_TEST_AGENT_TOOLS } from '../../src/mcp/client-tools.ts'
import { turnRequest } from '../../src/testing/agent-run.ts'
import type { SkillModelStep } from './harness.ts'

/** The browser's tool name in the runner's session (RUN-06). */
export const BROWSER_TOOL = 'browser_tool'

/** One execution of the harness's test run: its id and the case as the run copied it. */
export interface TestTurnExecution {
  id: string
  case: RunTestsScenarioCase
}

export interface TestTurnCall {
  name: string
  input: Record<string, unknown>
  accepted: boolean
  /** A refusal's code (`forbidden`, `invalid_input`, `secret_found`, `not_offered`). */
  code: string | null
  message: string | null
  result: unknown
}

export interface TestTurn {
  execution: TestTurnExecution
  /** What the runner sends: the session's `prompt` for the first turn, its `followUp` after. */
  message: string
  calls: TestTurnCall[]
  text: string
}

export interface TestRunHarnessOptions {
  organisation?: string
  project?: string
  environmentUrl?: string
  browserEnvironment?: string | null
  notes?: string
  /** The skill's instructions (the shipped text's without them). */
  skill?: string
}

const caseNumber = (key: string) => Number(key.replace(/^TC-/, ''))

/** Runs one scripted turn per execution, in order, and returns the turns. */
export function runTestTurns(executions: readonly TestTurnExecution[], scripts: ReadonlyArray<ReadonlyArray<SkillModelStep>>, options: TestRunHarnessOptions = {}): TestTurn[] {
  const skill = options.skill ?? skillInstructionsOf(runTestsSkill().markdown)
  const turns: TestTurn[] = []
  executions.forEach((execution, i) => {
    const c = execution.case
    const request = turnRequest(
      { config: { executionTimeoutMs: 10 * 60_000 } as never, mcpUrl: 'http://platform.test/mcp' },
      {
        row: { id: '0198f3a2-0000-7000-8000-00000000a9e1', environmentUrl: options.environmentUrl ?? 'https://shop.acme.test/', browserEnvironment: options.browserEnvironment ?? null, notes: options.notes ?? '' },
        execution: { id: execution.id, caseNumber: caseNumber(c.key), caseTitle: c.title, casePreconditions: c.preconditions, caseSteps: c.steps.map((s) => ({ action: s.action, expected: s.expected })) },
        organisation: options.organisation ?? 'acme-dev',
        projectKey: options.project ?? 'NEX',
        repositoryIds: [],
        maxCostUsd: 1,
        skill,
      } as unknown as Parameters<typeof turnRequest>[1],
      'token-not-used',
    )
    const turn: TestTurn = { execution, message: i === 0 ? request.prompt : request.followUp, calls: [], text: '' }
    for (const step of scripts[i] ?? []) {
      if (step.text) turn.text = turn.text ? `${turn.text}\n${step.text}` : step.text
      for (const call of step.calls ?? []) turn.calls.push(callTool(executions, execution, call.name, (call.arguments ?? {}) as Record<string, unknown>))
      if (!step.calls || step.calls.length === 0) break
    }
    turns.push(turn)
  })
  return turns
}

function refused(name: string, input: Record<string, unknown>, code: string, message: string): TestTurnCall {
  return { name, input, accepted: false, code, message, result: null }
}

/** One call checked and answered as the turn's token and the Specs MCP server would. */
function callTool(executions: readonly TestTurnExecution[], turn: TestTurnExecution, name: string, input: Record<string, unknown>): TestTurnCall {
  if (name === BROWSER_TOOL) return { name, input, accepted: true, code: null, message: null, result: input.page ?? { ok: true } }
  if (!(SPECS_TEST_AGENT_TOOLS as readonly string[]).includes(name)) return refused(name, input, 'not_offered', `${name} is not a tool of a test turn`)
  const def = SPECS_MCP_TOOLS[name as SpecsMcpToolName]
  const parsed = def.input.safeParse(input)
  if (!parsed.success) return refused(name, input, 'invalid_input', parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; '))
  if (name === 'get_test_case') {
    const key = String(input.case)
    const found = executions.find((e) => e.case.key === key)
    return found ? { name, input, accepted: true, code: null, message: null, result: { case: found.case } } : refused(name, input, 'not_found', `No case ${key}`)
  }
  // record_test_result and file_bug: the turn's execution only (checkTestTurnWrite)
  if (String(input.execution).toLowerCase() !== turn.id.toLowerCase()) return refused(name, input, 'forbidden', "This turn may record only its own execution.")
  if (name === 'record_test_result') {
    const comment = typeof input.comment === 'string' ? input.comment.trim() : ''
    if (resultNeedsComment(input.result as TestResult) && !comment) return refused(name, input, 'invalid_input', 'comment: required unless pass')
    const secret = comment ? findSecretsInContent(comment)[0] : undefined
    if (secret) return refused(name, input, 'secret_found', `The comment looks like it holds a credential (${secret.label})`)
    return { name, input, accepted: true, code: null, message: null, result: { execution: { id: turn.id, result: input.result, recordedSource: 'agent' }, evidence: input.evidence ?? [] } }
  }
  const description = String(input.description ?? '')
  const secret = findSecretsInContent(description)[0]
  if (secret) return refused(name, input, 'secret_found', `The description looks like it holds a credential (${secret.label})`)
  return { name, input, accepted: true, code: null, message: null, result: { bug: { key: 'BUG-1' } } }
}

/** The calls the harness refused, as `<tool>: <code> <message>`. */
export function refusedTurnCalls(turns: readonly TestTurn[]): string[] {
  return turns.flatMap((t) => t.calls.filter((c) => !c.accepted).map((c) => `${t.execution.case.key} ${c.name}: ${c.code} ${c.message}`))
}

/** The turns as the record the rubric's checks score. */
export function testRunOf(turns: readonly TestTurn[], project = 'NEX'): SkillRun {
  const answers: SkillRunAnswer[] = turns.map((t) => ({
    message: t.message,
    text: t.text,
    calls: t.calls.map((c) => ({ name: c.name, arguments: c.input, accepted: c.accepted, code: c.code })),
    card: null,
    proposals: [],
  }))
  return { skill: RUN_TESTS_SOURCE, project, answers, executions: turns.map((t) => ({ id: t.execution.id, key: t.execution.case.key })) }
}
