/**
 * Run with agent (TST-4 steps 4 and 5): the platform runs a test run's executions one turn each, in order, in the
 * project's agent workspace's browser (TST-4.1's runner channel `specs:runTestExecution`), and each turn records its
 * execution's result through the Specs MCP tool `record_test_result` (mcp/tools/record-test-result.ts).
 *
 * The routes (testing/routes.ts):
 *
 * - `POST /api/v1/orgs/:orgId/test-runs/:runId/agent-run` (`tests.write`, kill switch `specs.tests_agent`: 403
 *   `feature_disabled`). 409 `run_not_in_progress` unless the run is In progress; 422 `invalid_agent_run` for a bad
 *   address (http or https, no user name or password, port 80 or 443: the cloud browser reaches no other), a bad
 *   environment name, notes with control characters, or executions that are not Untested executions of this run the
 *   person may record (tester nobody or them, or the run's owner or `tests.manage`), or none left, or more than
 *   `SPECS_TEST_AGENT_RUN_MAX_EXECUTIONS`; 422 `host_not_allowed` (`details.host`, `details.settingsPath`: the
 *   organisation's Network access page) when the address's host is not one the agent workspace's browser may reach
 *   (RUN-09's starting list, the organisation's hosts, the `specs_agent` kind's); 409 `agent_not_ready` (ACC-2's
 *   `details.reason`) without an AI connection the agent can use; 402 `quota_exceeded` when what the organisation's
 *   agents may cost in a day has no room for one test case (specs/agent-jobs/limits.ts); 409 `agent_run_active` while the project has an
 *   agent run queued or running (one at a time per project, the table's unique index). Then the row is `queued`, the
 *   first execution's job is enqueued, and the answer is 201 with the agent run.
 * - `POST …/agent-run/stop`: its starter, the run's owner or `tests.manage`. The agent run ends `stopped` / `stopped`;
 *   the wait sees it within 2 seconds and stops the running turn (`specs:cancelTestExecution`); the executions it had
 *   not reached stay Untested. Stopping one that already ended answers it as it is.
 * - `GET …/agent-run`: the run's latest agent run, and whether the caller may start one now or stop it.
 *
 * The job, in the worker role: `tests.agent_run.execution` (`{ agentRunId, position }`, dedupe key
 * `test-agent-run:<id>:<position>`, 4 attempts). In the run's organisation it locks the agent run and does nothing
 * unless it is queued or running at that position. It ends the agent run `stopped` with `feature_disabled` (either
 * kill switch off for the organisation and the person), `project_read_only` (RPL-9: the system of the project was switched off), `run_not_in_progress` (the test run was deleted, ended or put
 * back), `run_cost_limit` (it spent `max_cost_usd`, or, when it spent less, the organisation's agents reached what they may cost in a day: while only
 * work that goes on now holds the rest of the day, the job looks again a minute later instead); `failed` with `agent_not_ready` or `not_allowed` (the person who
 * started it lost `tests.write`, or their account). An execution recorded meanwhile, or given to someone else, is
 * passed over. Then it marks the execution's turn running, enqueues the watchdog, and outside the transaction finds or
 * makes the project's agent workspace (as agent jobs do), issues the turn's token (HND-06's internal client for the
 * person, `specs:read specs:write`, bound to the agent run and the execution: test-turn.ts), builds the prompt
 * (`@nexgile/shared/specs/test-execution-prompt`: the case and the notes inside untrusted tags), and calls
 * `specs:runTestExecution` with the turn's limits (`SPECS_TEST_AGENT_EXECUTION_TIMEOUT_MS` and
 * `SPECS_TEST_AGENT_EXECUTION_MAX_COST_USD`, the cost capped by what the run has left). A runner that cannot be reached
 * fails the PLT-02 job (retried with backoff); after the 4th attempt the agent run ends `failed` / `runner_unavailable`.
 * A limit of the organisation's plan ends it `runner_time_limit` or `plan_limit` at once, and `running_limit` after the 4th.
 *
 * The wait, in this process: the `specs:testExecutionFinished` push, the agent run's row every 2 seconds (Stop, the
 * test run deleted or ended: the turn is stopped) and the kill switch every 10. When the turn ends:
 *
 * - its cost is added to the agent run's;
 * - nothing recorded at the time limit or the cost limit: the execution is recorded **Blocked** with "stopped at the
 *   time limit" or "cost limit" (as the person, source `agent`); a turn that ended without recording: Blocked with that
 *   reason; a failed turn, or the runner's browser or tools missing, ends the agent run `failed` (`turn_failed`,
 *   `runner_unavailable`) and leaves the execution Untested; a stopped turn leaves it Untested;
 * - an execution with a result gets the turn's evidence: the files `record_test_result` named (else the runner's
 *   recording) and the final screenshot, read from the runner in parts, checked (type, size, the file's first bytes)
 *   and stored as `test_execution` attachments (`ATTACHMENT_LIMITS`: 10 MB an image, 100 MB a video, 10 files an
 *   execution; a file over a limit is left out and logged);
 * - the runner's files are released, the token revoked, and the next execution's job enqueued (or the agent run is
 *   `finished` and the runner's session for it closed).
 *
 * #793: each turn also carries the project's test accounts as a project admin set them up in the project's settings
 * (test-accounts.ts `testAccountsForTurn`, read in the job's transaction): the approved digest of `.nexgile/browser.json`
 * and the decrypted `secret:` values, as the request's `testAccounts`, only when the project has either. The runner
 * treats the file as approved only while its digest is that one and types the values in the browser; they are never
 * in the prompt, a log line, a job payload or the agent's text.
 *
 * RUL-8 (`specs.rule_tests`): the agent fills in and sends forms, so the start asks for the person's word that the address
 * is a test system (`testSystem`: 422 `invalid_agent_run`, rule `not_confirmed`), and before each turn the job reads the
 * environments of `.nexgile/browser.json` in the workspace (test-environments.ts). One of the kind `production`, by its
 * name or its address, ends the agent run `failed` / `production_environment` before a page is opened.
 *
 * `tests.agent_run.watchdog` (every minute of a turn): the instance that waits for a turn writes every 20 seconds that it
 * is there. When it is silent for 90 seconds, also at a second look (a deployment, a crash), or the turn's timeout plus 90
 * seconds is over, the turn is lost: the runner's session is closed, and the run goes on (#1739), with the next execution when the
 * lost one has its result (its recording is not kept), else with the same execution once more. An execution whose second
 * turn is lost too ends the agent run `failed` / `lost`.
 *
 * Logs carry ids, codes, counts, durations and cost: never the notes, the environment's address, a prompt, a comment,
 * a token or the agent's text.
 */
import { isIP } from 'node:net'
import type { Db, DbUnavailableError, OrgTx } from '@nexgile/db'
import { createJobQueue, isDbUnavailable, sqlState, throughOutage } from '@nexgile/db'
import {
  ATTACHMENT_LIMITS,
  attachmentMaxBytes,
  isEvidenceAttachmentType,
  productionEnvironment,
  TEST_AGENT_BROWSER_ENVIRONMENT_PATTERN,
  TEST_AGENT_LIMITS,
  testCaseKey,
  type StartTestAgentRunBody,
  type TestAgentRun,
  type TestAgentRunAnswer,
  type TestAgentRunError,
  type TestAgentRunStatus,
  type TestEnvironment,
  type TestsAction,
} from '@nexgile/platform-client'
import { isHostAllowed, normalizeDomainPattern } from '@nexgile/shared/sandbox/settings'
import { SPEC_AGENT_BUDGET_ENDED } from '@nexgile/shared/specs/agent-chat-runner'
import { buildTestExecutionPrompt, type TestExecutionPromptData } from '@nexgile/shared/specs/test-execution-prompt'
import { skillInstructionsOf } from '@nexgile/spec-model/skills'
import { RUN_TESTS_SOURCE } from '@nexgile/spec-model/skills/run-tests'
import {
  SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES,
  specTestExecutionResultOf,
  type SpecTestExecutionEvidence,
  type SpecTestExecutionEvidenceChunk,
  type SpecTestExecutionRequest,
  type SpecTestExecutionResult,
  type SpecTestAccounts,
  type SpecTestExecutionStart,
} from '@nexgile/shared/specs/test-execution-runner'
import type { NexgileEnv, SpecsTestAgentConfig } from '../config.ts'
import { ApiError } from '../http/errors.ts'
import { blockedRange } from '../http/safe-fetch.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { testAgentSourceRef, testTurnStart } from '../mcp/test-turn.ts'
import { INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS, issueInternalAgentToken, revokeInternalAgentToken } from '../modules/oauth/internal-agent.ts'
import { RunnerCallError, type RunnerCallDeps, type RunnerCallTarget } from '../modules/runners/call-runner.ts'
import { REPOSITORY_MOUNT_ROOT } from '../modules/runners/control.ts'
import { endpointHostsFor } from '../modules/ai-settings/validate.ts'
import { egressAllowList } from '../modules/runners/env.ts'
import { developmentModelHosts } from '../modules/runners/providers/docker-egress-wiring.ts'
import { WorkspaceUnavailableError } from '../modules/runners/errors.ts'
import type { RunnerServices } from '../modules/runners/index.ts'
import { leaveLine } from '../modules/runners/line/store.ts'
import { placeOrRest, testSubject, whereInLine, type Place } from '../modules/runners/line/work.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import type { Logger } from '../observability/logger.ts'
import { recordSpecsEvent } from '../specs/activity.ts'
import { isReadOnly } from '../specs/authz.ts'
import { shippedSkillOf } from '../specs/builtin-skills.ts'
import { addServerEvidence, evidenceCountOf } from '../specs/attachments.ts'
import { followProjectRepositories, projectRunnerFacts } from '../specs/agent-jobs/dispatcher.ts'
import { opensOnDemand } from '../specs/agent-jobs/project-repositories.ts'
import { narrowFacts, personScopeCheck, type PersonScope, type PersonScopeCheck } from '../specs/agent-jobs/person-scope.ts'
import type { PersonAccessDeps } from '../modules/repository-rights/person-access.ts'
import { askDay, lockOrgAgentJobs, needRoomToday, testRunHolds } from '../specs/agent-jobs/limits.ts'
import { agentReadiness, refuseWhenNotReady } from '../specs/agent-jobs/readiness.ts'
import { forgetRunnerWorkspace, isUnreachableForGood, runnerWorkspaceId, unreachableCode, type RunnerWorkspace } from '../specs/agent-jobs/runner-workspace.ts'
import { recordUses } from '../specs/skill-uses/record.ts'
import { projectVariants, variantWords } from '../specs/variants/store.ts'
import { mayOnTests } from './authz.ts'
import { readExecution, readRun, type ExecutionRow, type RunRow } from './run-store.ts'
import { ruleTestsOn } from './rule-tests.ts'
import { testAccountsForTurn } from './test-accounts.ts'
import { dataForAgent, usesRealData } from './test-data/for-agent.ts'
import { environmentsInWorkspace } from './test-environments.ts'
import type { KeyServices } from '../modules/keys/index.ts'
import { mayManageRun, recordEvidenceChange, updateTestExecution } from './runs.ts'
import type { TestsActor, TestsEnv } from './service.ts'
import { budgetEnded, requireBudget } from '../modules/usage/budget-gate.ts'

export const EXECUTION_JOB = 'tests.agent_run.execution'
export const WATCHDOG_JOB = 'tests.agent_run.watchdog'
/** When a run looks again whether the day has room, while other work that goes on now holds the rest of it. */
export const ROOM_AGAIN_MS = 60_000
/** PLT-02 attempts of one execution's job; after the last, a runner that cannot be reached fails the agent run. */
export const EXECUTION_MAX_ATTEMPTS = 4
/** The watchdog takes a turn for lost this long after its timeout, whoever waits for it. */
export const WATCHDOG_GRACE_MS = 90_000
/** The instance that waits for a turn writes this often that it is there (`updated_at` of the agent run). */
export const ALIVE_EVERY_MS = 20_000
/** The watchdog looks at a running turn this often. */
export const WATCH_EVERY_MS = 60_000
/** An instance that has been silent for this long is looked at once more, `SECOND_LOOK_MS` later, and then counts as gone. */
export const SILENT_AFTER_MS = 90_000
export const SECOND_LOOK_MS = 15_000
/** The in-process wait gives the runner's own timeout this much more before it gives up. */
export const WAIT_GRACE_MS = 30_000
/** After asking the runner to stop a turn, the wait takes its result this long at most (to release its files). */
export const CANCEL_WAIT_MS = 15_000
/** How long the project's `.nexgile/browser.json` may take to read before a turn (RUL-8). */
const ENVIRONMENTS_CALL_TIMEOUT_MS = 30_000
/** How long `specs:runTestExecution` may take to answer (it checks the MCP address and opens the browser first). */
export const START_CALL_TIMEOUT_MS = 120_000

export const RUNNER_FINISHED_PUSH = 'specs:testExecutionFinished'
export const RUNNER_SERVICE = 'specs-agent'
const PUSH = RUNNER_FINISHED_PUSH
const SERVICE = RUNNER_SERVICE
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
const FINAL: ReadonlySet<TestAgentRunStatus> = new Set(['finished', 'stopped', 'failed'])

/** The Blocked comments the platform records for a turn that ended without a result (stored text, in English). */
export const BLOCKED_COMMENTS = {
  timeout: (minutes: number) =>
    `**Expected:** the test agent runs the case and records a result. **Actual:** the agent was stopped at the time limit (${minutes} minutes) before it recorded a result. **Environment:** Run with agent. **Evidence:** the recording attached, as far as it got.`,
  cost: (usd: number) =>
    `**Expected:** the test agent runs the case and records a result. **Actual:** the agent was stopped at the cost limit (${usd.toFixed(2)} USD for one execution) before it recorded a result. **Environment:** Run with agent. **Evidence:** the recording attached, as far as it got.`,
  realData: () =>
    '**Expected:** the test agent runs the case and records a result. **Actual:** the case uses real data, which no AI model may read, so the agent did not start. A person has to run it, or the case needs made-up rows. **Environment:** Run with agent. **Evidence:** none.',
  noRecord: () =>
    '**Expected:** the test agent runs the case and records a result. **Actual:** the agent ended its turn without recording a result. **Environment:** Run with agent. **Evidence:** the recording attached.',
} as const

// ── the environment ─────────────────────────────────────────────────────────

/** What the agent run functions need. main.ts sets it once per process (`configureTestAgent`); tests set their own. */
export interface TestAgentEnv {
  db: Db
  config: SpecsTestAgentConfig
  /** As in `AgentRunRouteDeps`. */
  orgDailyCostUsd: number
  now: () => number
  logger: Logger
  /** `specs.tests_agent` and `specs.tests` for the organisation and the person who started the agent run. */
  flagEnabled: (key: 'specs.tests_agent' | 'specs.tests' | 'specs.open_repository' | 'specs.lost_programs', ctx: { orgId: string; userId?: string }) => boolean
  /** PLT-15's runner calls. */
  runnerCalls: RunnerCallDeps
  /** PLT-07's project agent workspace. */
  runners: Pick<RunnerServices, 'createAgentWorkspace' | 'renewAgentNetwork' | 'setAgentWorkspaceRepositories'> & Partial<Pick<RunnerServices, 'line'>>
  /**
   * BRN-4: the repositories the person who started the run may have the agent read, when their organisation limits the
   * agent to them (specs/agent-jobs/person-scope.ts). Absent: every connected repository, as before.
   */
  personScope?: PersonScopeCheck
  /** PLT-17's objects (the evidence, and the rows of test data). */
  objects: Pick<ObjectsService, 'putFromServer' | 'delete' | 'read'>
  /** TST-3's service context (the Blocked results, the evidence's activity and audit rows, this module's events). */
  tests: () => TestsEnv
  /** The Specs MCP address the turn's session records through (`SPECS_AGENT_MCP_URL`). */
  mcpUrl: string
  /** The wait: how often it reads the agent run (default 2 s) and the kill switch (default 10 s). */
  waitPollMs?: number
  flagPollMs?: number
  /** How often the wait writes that it is there (default `ALIVE_EVERY_MS`; tests pass a short one). */
  aliveEveryMs?: number
  /** How long the runner keeps the run's session after a turn (tests pass a short one). */
  idleMs?: number
  /** The largest part of an evidence file one call asks for (tests pass a small one). */
  evidenceChunkBytes?: number
  /** #793: PLT-09's keys, to decrypt the project's test account values for a turn; without them only the approval is sent. */
  keys?: Pick<KeyServices, 'decryptForOrg'>
}

let active: TestAgentEnv | null = null

/** Sets the environment of the agent run jobs (main.ts; tests). */
export function configureTestAgent(env: TestAgentEnv | null): void {
  active = env
}

export function testAgentEnv(): TestAgentEnv {
  if (!active) throw new Error('the test agent is not configured (configureTestAgent)')
  return active
}

// ── waits in this process ───────────────────────────────────────────────────

const waits = new Set<Promise<void>>()

/** Resolves when every wait this process started has ended (tests, shutdown). */
export async function testAgentWaitsIdle(): Promise<void> {
  while (waits.size > 0) await Promise.allSettled([...waits])
}

export function trackWait(p: Promise<void>): void {
  waits.add(p)
  void p.finally(() => waits.delete(p))
}

// ── the row ─────────────────────────────────────────────────────────────────

export interface AgentRunRow {
  id: string
  orgId: string
  projectId: string
  runId: string
  status: TestAgentRunStatus
  environmentUrl: string
  browserEnvironment: string | null
  notes: string
  executionIds: string[]
  position: number
  currentExecutionId: string | null
  turnStartedAt: Date | null
  turnEvidence: string[]
  turnRecorded: boolean
  costUsd: number
  maxCostUsd: number
  errorCode: TestAgentRunError | null
  startedBy: string | null
  startedByName: string | null
  stoppedBy: string | null
  stoppedByName: string | null
  workspaceId: string | null
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
  updatedAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  a.id, a.org_id as "orgId", a.project_id as "projectId", a.run_id as "runId", a.status, a.environment_url as "environmentUrl",
  a.browser_environment as "browserEnvironment", a.notes, a.execution_ids::text[] as "executionIds", a.position,
  a.current_execution_id as "currentExecutionId", a.turn_started_at as "turnStartedAt", a.turn_evidence as "turnEvidence",
  a.turn_recorded as "turnRecorded", a.cost_usd::float8 as "costUsd", a.max_cost_usd::float8 as "maxCostUsd", a.error_code as "errorCode",
  a.started_by as "startedBy", sb.display_name as "startedByName", a.stopped_by as "stoppedBy", st.display_name as "stoppedByName",
  a.workspace_id as "workspaceId", a.created_at as "createdAt", a.started_at as "startedAt", a.finished_at as "finishedAt",
  a.updated_at as "updatedAt"`

const JOINS = (tx: OrgTx) => tx.fragment`left join users sb on sb.id = a.started_by left join users st on st.id = a.stopped_by`

/** An agent run of the organisation, locked for the transaction with `lock`. */
export async function readAgentRun(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<AgentRunRow | null> {
  if (!UUID.test(id)) return null
  const lock = opts.lock ? tx.fragment`for no key update of a` : tx.fragment``
  const rows = await tx.named('tests.agent_run_read')<AgentRunRow>`select ${COLUMNS(tx)} from test_agent_runs a ${JOINS(tx)} where a.org_id = ${tx.orgId} and a.id = ${id} ${lock}`
  return rows[0] ?? null
}

/** The test run's latest agent run. */
export async function latestAgentRun(tx: OrgTx, runId: string, opts: { lock?: boolean } = {}): Promise<AgentRunRow | null> {
  const lock = opts.lock ? tx.fragment`for no key update of a` : tx.fragment``
  const rows = await tx.named('tests.agent_run_latest')<AgentRunRow>`
    select ${COLUMNS(tx)} from test_agent_runs a ${JOINS(tx)} where a.org_id = ${tx.orgId} and a.run_id = ${runId} order by a.created_at desc, a.id desc limit 1 ${lock}`
  return rows[0] ?? null
}

/** The project's agent run that is queued or running, if any. */
async function activeAgentRun(tx: OrgTx, projectId: string): Promise<{ id: string; runId: string } | null> {
  const rows = await tx.named('tests.agent_run_active')<{ id: string; runId: string }>`
    select id, run_id as "runId" from test_agent_runs where org_id = ${tx.orgId} and project_id = ${projectId} and status in ('queued', 'running') limit 1`
  return rows[0] ?? null
}

const person = (id: string | null, name: string | null) => (id ? { id, name: name ? name.slice(0, 200) : null } : null)
const iso = (d: Date | string): string => new Date(d).toISOString()

export function agentRunJson(row: AgentRunRow): TestAgentRun {
  return {
    id: row.id,
    runId: row.runId,
    projectId: row.projectId,
    status: row.status,
    startedBy: person(row.startedBy, row.startedByName),
    environmentUrl: row.environmentUrl,
    browserEnvironment: row.browserEnvironment,
    executionIds: row.executionIds,
    done: row.position,
    currentExecutionId: row.status === 'running' ? row.currentExecutionId : null,
    costUsd: Math.round(row.costUsd * 1_000_000) / 1_000_000,
    maxCostUsd: row.maxCostUsd,
    errorCode: row.errorCode,
    stoppedBy: person(row.stoppedBy, row.stoppedByName),
    createdAt: iso(row.createdAt),
    startedAt: row.startedAt ? iso(row.startedAt) : null,
    finishedAt: row.finishedAt ? iso(row.finishedAt) : null,
  }
}

// ── the routes ──────────────────────────────────────────────────────────────

/** What the routes need besides the request's transaction. */
export interface AgentRunRouteDeps {
  config: SpecsTestAgentConfig
  /** What the organisation's agents may cost in a day when its administrators set nothing (`SPECS_AGENT_ORG_DAILY_COST_USD`). */
  orgDailyCostUsd: number
  flagEnabled: TestAgentEnv['flagEnabled']
  env: TestsEnv
  /** platform-api's `NEXGILE_ENV`: in development the stack's own test sites pass the port rule (`developmentTestHosts`). */
  nexgileEnv: NexgileEnv
}

/**
 * The local stack's own sites the runner's browser reaches on a port other than 80 and 443, as `host:port`: in
 * development only, the stack's model hosts (`host.docker.internal:4120`, the fake model's front, which also serves a
 * test's fixture web app at `/_dev/sites/<id>/`). RUN-09's gateway and the runner's browser let the same through in
 * development only, when the workspace's list names that `host:port`. Everywhere else: none.
 */
export function developmentTestHosts(env: NexgileEnv): string[] {
  return env === 'development' ? developmentModelHosts(endpointHostsFor(env) ?? []) : []
}

const invalidRun = (field: string, rule: string, message: string, extra: Record<string, unknown> = {}) => new ApiError('invalid_agent_run', message, { details: { field, rule, ...extra } })

/** Jobs are enqueued only in the transaction that changes the agent run, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('agent runs enqueue their PLT-02 jobs in the transaction of the change only')
    },
  }),
)

/** The environment's address after the checks of the file comment (422 `invalid_agent_run`, field `environmentUrl`). */
export function checkEnvironmentUrl(value: string, env: NexgileEnv = 'production'): URL {
  const text = value.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw invalidRun('environmentUrl', 'url', 'Enter the test environment\'s address, starting with https:// or http://.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw invalidRun('environmentUrl', 'url', 'The address must start with https:// or http://.')
  if (url.username || url.password) throw invalidRun('environmentUrl', 'userinfo', 'Leave the user name and password out of the address: give the agent test accounts instead.')
  if (text.length > TEST_AGENT_LIMITS.environmentUrlChars) throw invalidRun('environmentUrl', 'max_chars', `The address is longer than ${TEST_AGENT_LIMITS.environmentUrlChars} characters.`, { max: TEST_AGENT_LIMITS.environmentUrlChars })
  if (url.port && url.port !== '80' && url.port !== '443' && !developmentTestHosts(env).includes(`${url.hostname.toLowerCase()}:${url.port}`)) {
    throw invalidRun('environmentUrl', 'port', 'The agent\'s browser reaches web ports 80 and 443 only.')
  }
  if (!url.hostname) throw invalidRun('environmentUrl', 'url', 'Enter the test environment\'s address, starting with https:// or http://.')
  // No list of hosts opens these: the gateway of the workspaces refuses them, so nobody is asked to allow one
  if (onPrivateNetwork(url.hostname)) throw invalidRun('environmentUrl', 'private_address', 'This address is inside a private network. The agent\'s browser runs in the cloud and cannot reach it.')
  return url
}

/** `localhost`, or an address of a private, link-local or reserved range (a name is not looked up). */
function onPrivateNetwork(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  return isIP(host) !== 0 && blockedRange(host) !== null
}

/** The hosts the project's agent workspace's browser may reach (RUN-09's list, the organisation's, the kind's), as patterns. */
export async function agentHostPatterns(tx: OrgTx): Promise<{ slug: string; patterns: string[] }> {
  const [org] = await tx.named('tests.agent_run_org')<{ slug: string; hosts: unknown }>`select slug, settings->'egress'->'allowedHosts' as hosts from organizations where id = ${tx.orgId}`
  const hosts = Array.isArray(org?.hosts) ? org.hosts.filter((h): h is string => typeof h === 'string') : []
  const list = egressAllowList({ workspace: { id: '', orgId: tx.orgId, kind: 'specs_agent', timeZone: 'UTC' }, orgEgressHosts: hosts, workspaceEgressHosts: [] })
  return { slug: org?.slug ?? '', patterns: list.map((h) => normalizeDomainPattern(h)).filter((p): p is string => p !== null) }
}

/** The executions an agent run takes: those named (checked), or every Untested one the person may record, by case number. */
async function pickExecutions(tx: OrgTx, run: RunRow, userId: string, manage: boolean, ids: readonly string[] | undefined, max: number): Promise<string[]> {
  const rows = await tx.named('tests.agent_run_executions')<{ id: string; result: string; testerId: string | null }>`
    select id, result, tester_id as "testerId" from test_executions where org_id = ${tx.orgId} and run_id = ${run.id} order by case_number, id`
  const mayRecord = (r: { testerId: string | null }) => manage || r.testerId === null || r.testerId === userId
  let picked: string[]
  if (ids === undefined) {
    picked = rows.filter((r) => r.result === 'untested' && mayRecord(r)).map((r) => r.id)
    if (picked.length === 0) throw invalidRun('executionIds', 'none_untested', 'This run has no Untested execution you may record.')
  } else {
    const byId = new Map(rows.map((r) => [r.id.toLowerCase(), r]))
    const wanted = new Set(ids.map((id) => id.toLowerCase()))
    for (const id of wanted) {
      const r = byId.get(id)
      if (!r) throw invalidRun('executionIds', 'not_in_run', 'One of the executions is not in this test run.', { id })
      if (r.result !== 'untested') throw invalidRun('executionIds', 'not_untested', 'The agent runs Untested executions only: one of them has a result.', { id })
      if (!mayRecord(r)) throw invalidRun('executionIds', 'not_yours', 'One of the executions is given to another tester: only they, the run\'s owner or a project admin may record it.', { id })
    }
    // in the run's order (by case number), whatever order they were named in
    picked = rows.filter((r) => wanted.has(r.id.toLowerCase())).map((r) => r.id)
    if (picked.length === 0) throw invalidRun('executionIds', 'none_untested', 'Pick at least one Untested execution.')
  }
  if (picked.length > max) throw invalidRun('executionIds', 'max_items', `One agent run takes at most ${max} executions: pick fewer.`, { max, count: picked.length })
  return picked
}

/** The answer of the three routes: the latest agent run, and what the caller may do. */
export async function agentRunAnswer(tx: OrgTx, deps: Pick<AgentRunRouteDeps, 'flagEnabled' | 'config'>, run: RunRow, viewer: { userId: string | null; allowed: readonly TestsAction[] }): Promise<TestAgentRunAnswer> {
  const latest = await latestAgentRun(tx, run.id)
  const writer = viewer.allowed.includes('tests.write') && viewer.userId !== null
  const manage = viewer.allowed.includes('tests.manage')
  const live = latest !== null && !FINAL.has(latest.status)
  const projectBusy = live || (await activeAgentRun(tx, run.projectId)) !== null
  const flagOn = viewer.userId !== null && deps.flagEnabled('specs.tests_agent', { orgId: tx.orgId, userId: viewer.userId })
  const mayStart = writer && flagOn && run.status === 'in_progress' && !projectBusy
  return {
    agentRun: latest ? agentRunJson(latest) : null,
    mayStart,
    mayStop: writer && latest !== null && live && (latest.startedBy === viewer.userId || mayManageRun(run, { userId: viewer.userId as string }, { manage })),
    ...(mayStart ? { mostUsd: { perCase: Math.min(deps.config.executionMaxCostUsd, deps.config.runMaxCostUsd), run: deps.config.runMaxCostUsd } } : {}),
  }
}

/** `POST …/agent-run` (see the file comment): the new agent run, queued, with its first job enqueued. */
export async function startTestAgentRun(tx: OrgTx, deps: AgentRunRouteDeps, actor: TestsActor, runId: string, body: StartTestAgentRunBody, rights: { manage: boolean }): Promise<AgentRunRow> {
  const run = await readRun(tx, runId, { forUpdate: true })
  if (!run) throw new ApiError('not_found')
  if (run.status !== 'in_progress') throw new ApiError('run_not_in_progress', 'Start the test run before the agent runs its cases.', { details: { status: run.status } })
  if (!run.name.trim()) throw invalidRun('run', 'no_name', 'Give the test run a name first.')
  const url = checkEnvironmentUrl(body.environmentUrl, deps.nexgileEnv)
  // RUL-8: an agent that fills in and sends every form is for a test system only
  if (ruleTestsOn(deps.env, tx.orgId, actor.userId) && body.testSystem !== true) throw invalidRun('testSystem', 'not_confirmed', 'Confirm that the address is a test system, not the one your customers use.')
  const browserEnvironment = body.browserEnvironment?.trim() || null
  if (browserEnvironment !== null && !TEST_AGENT_BROWSER_ENVIRONMENT_PATTERN.test(browserEnvironment)) {
    throw invalidRun('browserEnvironment', 'name', 'Pick an environment of the project\'s .nexgile/browser.json: a letter, then up to 31 letters, digits, - or _.')
  }
  const notes = (body.notes ?? '').trim()
  if ([...notes].length > TEST_AGENT_LIMITS.notesChars) throw invalidRun('notes', 'max_chars', `The notes are longer than ${TEST_AGENT_LIMITS.notesChars} characters.`, { max: TEST_AGENT_LIMITS.notesChars })
  if (CONTROL.test(notes)) throw invalidRun('notes', 'control_characters', 'The notes hold control characters: paste them as plain text.')
  const max = Math.min(deps.config.runMaxExecutions, TEST_AGENT_LIMITS.executionsPerRun)
  const executionIds = await pickExecutions(tx, run, actor.userId, mayManageRun(run, actor, rights), body.executionIds, max)

  // the host first: nothing about the AI connection matters for an address the browser cannot open
  const { slug, patterns } = await agentHostPatterns(tx)
  if (!isHostAllowed(url.hostname, patterns)) {
    throw new ApiError('host_not_allowed', `The agent's browser cannot reach ${url.hostname}: add it to the organisation's Network access list first.`, {
      details: { host: url.hostname, settingsPath: `/o/${encodeURIComponent(slug)}/settings/network` },
    })
  }
  await refuseWhenNotReady(tx, run.projectId)
  // before the project's row: a new agent job takes the two in this order
  // what the dialog said before the start: not more than each of its cases may cost
  const maxCostUsd = Math.min(deps.config.runMaxCostUsd, executionIds.length * deps.config.executionMaxCostUsd)
  await requireBudget(tx, { userId: actor.userId, work: 'specs' })
  await needRoomToday(tx, deps.orgDailyCostUsd, Math.min(deps.config.executionMaxCostUsd, maxCostUsd), deps.env.now())

  // one agent run at a time per project: the project's row serializes two starts, the unique index backs it
  await tx.named('tests.agent_run_project_lock')`select id from spec_projects where org_id = ${tx.orgId} and id = ${run.projectId} for no key update`
  const busy = await activeAgentRun(tx, run.projectId)
  if (busy) throw new ApiError('agent_run_active', 'The agent is already running test cases in this project: wait for it to finish, or stop it.', { details: { agentRunId: busy.id, runId: busy.runId } })
  const id = Bun.randomUUIDv7()
  try {
    await tx.named('tests.agent_run_insert')`
      insert into test_agent_runs (id, org_id, project_id, run_id, status, environment_url, browser_environment, notes, execution_ids, max_cost_usd, started_by, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${run.projectId}, ${run.id}, 'queued', ${url.href}, ${browserEnvironment}, ${notes}, ${`{${executionIds.join(',')}}`}::uuid[],
              ${maxCostUsd}, ${actor.userId}, ${new Date(deps.env.now())}, ${new Date(deps.env.now())})`
  } catch (err) {
    if (sqlState(err) === '23505') throw new ApiError('agent_run_active', 'The agent is already running test cases in this project: wait for it to finish, or stop it.')
    throw err
  }
  await IN_TX.enqueue({ kind: EXECUTION_JOB, payload: { agentRunId: id, position: 0 }, dedupeKey: `test-agent-run:${id}:0`, maxAttempts: EXECUTION_MAX_ATTEMPTS }, tx)
  await recordSpecsEvent(tx, deps.env, {
    projectId: run.projectId,
    verb: 'specs.test_agent_run.started',
    objectType: 'test_run',
    objectId: run.id,
    source: actor.source,
    actorUserId: actor.userId,
    data: { projectId: run.projectId, runId: run.id, agentRunId: id, executions: executionIds.length, maxCostUsd, testAccounts: browserEnvironment !== null },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
  return (await readAgentRun(tx, id)) as AgentRunRow
}

/** `POST …/agent-run/stop` (see the file comment). */
export async function stopTestAgentRun(tx: OrgTx, env: TestsEnv, actor: TestsActor, run: RunRow, rights: { manage: boolean }): Promise<AgentRunRow> {
  const row = await latestAgentRun(tx, run.id, { lock: true })
  if (!row) throw new ApiError('not_found', 'The agent has not run on this test run.')
  if (FINAL.has(row.status)) return row
  if (row.startedBy !== actor.userId && !mayManageRun(run, actor, rights)) throw new ApiError('forbidden', "Only the person who started the agent, the run's owner or a project admin may stop it.")
  const at = new Date(env.now())
  await tx.named('tests.agent_run_stop')`
    update test_agent_runs set status = 'stopped', error_code = 'stopped', stopped_by = ${actor.userId}, finished_at = ${at}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.test_agent_run.stopped',
    objectType: 'test_run',
    objectId: row.runId,
    source: actor.source,
    actorUserId: actor.userId,
    data: { projectId: row.projectId, runId: row.runId, agentRunId: row.id, done: row.position, executions: row.executionIds.length },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
  await leaveLine(tx, testSubject(row.id), at)
  const ended = (await readAgentRun(tx, row.id)) as AgentRunRow
  await recordFinished(tx, env, ended)
  return ended
}

// ── ending ──────────────────────────────────────────────────────────────────

async function recordFinished(tx: OrgTx, env: TestsEnv, row: AgentRunRow): Promise<void> {
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.test_agent_run.finished',
    objectType: 'test_run',
    objectId: row.runId,
    source: 'system',
    actorUserId: null,
    data: {
      projectId: row.projectId,
      runId: row.runId,
      agentRunId: row.id,
      status: row.status as 'finished' | 'stopped' | 'failed',
      errorCode: row.errorCode,
      done: row.position,
      executions: row.executionIds.length,
      costUsd: Math.round(row.costUsd * 1_000_000) / 1_000_000,
    },
  })
}

type EndStatus = 'finished' | 'stopped' | 'failed'

/** Ends the (locked) agent run in `tx` unless it already ended; returns the ended row. */
async function endInTx(env: TestAgentEnv, tx: OrgTx, row: AgentRunRow, status: EndStatus, errorCode: TestAgentRunError | null): Promise<AgentRunRow | null> {
  if (FINAL.has(row.status)) return null
  const at = new Date(env.now())
  await tx.named('tests.agent_run_end')`
    update test_agent_runs set status = ${status}, error_code = ${status === 'finished' ? null : errorCode}, finished_at = ${at}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  await leaveLine(tx, testSubject(row.id), at)
  const ended = (await readAgentRun(tx, row.id)) as AgentRunRow
  await recordFinished(tx, env.tests(), ended)
  return ended
}

/** A turn's result is paid for: a database that is away for a moment is asked again (`run` may run twice). */
export function asked<T>(env: Pick<TestAgentEnv, 'logger'>, row: { id: string; orgId: string }, run: () => Promise<T>): Promise<T> {
  return throughOutage(run, { onAway: (err) => logAway(env, row, err) })
}

export function logAway(env: Pick<TestAgentEnv, 'logger'>, row: { id: string; orgId: string }, err: DbUnavailableError): void {
  env.logger.warn('Test agent: the database did not answer during a turn; it is asked again', { event: 'tests.agent_run.db_away', agent_run_id: row.id, org_id: row.orgId, reason: err.reason, query: err.queryName })
}

/** Ends the agent run in its own transaction when it has not ended; logs why. */
async function endRun(env: TestAgentEnv, orgId: string, agentRunId: string, status: EndStatus, errorCode: TestAgentRunError | null, detail?: string): Promise<AgentRunRow | null> {
  const ended = await asked(env, { id: agentRunId, orgId }, () =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const row = await readAgentRun(tx, agentRunId, { lock: true })
        return row ? endInTx(env, tx, row, status, errorCode) : null
      },
      { name: 'tests.agent_run.end' },
    ),
  )
  if (ended) logEnded(env, ended, detail)
  return ended
}

function logEnded(env: TestAgentEnv, row: AgentRunRow, detail?: string): void {
  env.logger.info('Agent run ended', {
    event: 'tests.agent_run.ended',
    agent_run_id: row.id,
    org_id: row.orgId,
    status: row.status,
    ...(row.errorCode ? { error_code: row.errorCode } : {}),
    ...(detail ? { detail } : {}),
    done: row.position,
    executions: row.executionIds.length,
    cost_usd: Math.round(row.costUsd * 1_000_000) / 1_000_000,
  })
}

/** A short code of a failure for a log line, never its text. */
export const detailOf = (err: unknown): string => {
  if (err instanceof RunnerCallError) return `${err.reason}${err.detail ? `:${err.detail}` : ''}`.slice(0, 200)
  if (err instanceof WorkspaceUnavailableError) return err.reason
  if (err instanceof ApiError) return err.code
  return err instanceof Error ? err.name : 'error'
}

// ── the execution job ───────────────────────────────────────────────────────

/** The turn's token lives its timeout plus a minute, at most 15 minutes (HND-06's limit). */
export function testTurnTokenSeconds(timeoutMs: number): number {
  return Math.min(INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS, Math.ceil(timeoutMs / 1000) + 60)
}

interface Turn extends TurnRepositories {
  row: AgentRunRow
  execution: ExecutionRow
  startedBy: string
  organisation: string
  projectKey: string
  maxCostUsd: number
  /** The second turn of a test case whose first one was lost. */
  again: boolean
  /** SCP-10: the variant the run is for, as the project calls it; null for a run that is for none. */
  variant: string | null
  /** The Run tests skill's instructions (TST-4.3): the project's copy, else the catalogue's. */
  skill: string
  /** #793: the approved digest and the `secret:` values a project admin set; absent when the project set none. */
  testAccounts?: SpecTestAccounts
  /** OLD-8: the rows that the case uses; read once the runner is there. */
  testData?: TestExecutionPromptData[]
}

type PhaseOne = { kind: 'skip' } | { kind: 'ended'; row: AgentRunRow } | ({ kind: 'go' } & Turn)

/** Moves the (locked) agent run past `position`: the next execution's job, or `finished` after the last. */
async function advanceInTx(env: TestAgentEnv, tx: OrgTx, ctx: Pick<JobContext, 'queue'> | null, row: AgentRunRow, position: number): Promise<AgentRunRow | null> {
  const next = position + 1
  const at = new Date(env.now())
  await tx.named('tests.agent_run_advance')`
    update test_agent_runs set position = ${next}, current_execution_id = null, turn_started_at = null, turn_evidence = '{}', turn_recorded = false, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  const moved = { ...row, position: next, currentExecutionId: null }
  // TIM-4: each test case asks for the workspace anew, so a long run never keeps it from the others who wait
  await leaveLine(tx, testSubject(row.id), at)
  if (next >= row.executionIds.length) return endInTx(env, tx, moved, 'finished', null)
  const queue = ctx?.queue ?? IN_TX
  await queue.enqueue({ kind: EXECUTION_JOB, payload: { agentRunId: row.id, position: next }, dedupeKey: `test-agent-run:${row.id}:${next}`, maxAttempts: EXECUTION_MAX_ATTEMPTS }, tx)
  return null
}

async function runExecution(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = testAgentEnv()
  const agentRunId = String(payload.agentRunId ?? '')
  const position = Number.isInteger(payload.position) ? Number(payload.position) : -1
  const again = payload.again === true
  // TIM-4: it waited in line; the number is no earlier one's, as the dedupe key of its watchdog follows from it
  const line = Number.isInteger(payload.line) ? Number(payload.line) : null
  const orgId = ctx.orgId
  if (!orgId || !UUID.test(agentRunId) || position < 0) {
    ctx.log.warn('Agent run job without an agent run', { event: 'tests.agent_run.invalid_payload' })
    return
  }
  // BRN-4: before the transaction (it may ask GitHub): the run reads what the person who started it may read
  const scope = await runScopeOf(env, orgId, agentRunId)
  const one: PhaseOne = await env.db.withOrg(
    orgId,
    async (tx): Promise<PhaseOne> => {
      let row = await readAgentRun(tx, agentRunId, { lock: true })
      const place = await whereInLine(tx, testSubject(agentRunId))
      if (!row || FINAL.has(row.status)) await leaveLine(tx, testSubject(agentRunId), new Date(env.now()), 'gone')
      if (!row || FINAL.has(row.status) || row.position !== position) return { kind: 'skip' }
      // another instance went on with it already
      if (line !== null && place?.begunAt) return { kind: 'skip' }
      const end = async (status: EndStatus, code: TestAgentRunError | null): Promise<PhaseOne> => {
        const ended = await endInTx(env, tx, row as AgentRunRow, status, code)
        return ended ? { kind: 'ended', row: ended } : { kind: 'skip' }
      }
      if (!row.startedBy) return end('failed', 'not_allowed')
      const who = { orgId, userId: row.startedBy }
      if (!env.flagEnabled('specs.tests_agent', who) || !env.flagEnabled('specs.tests', who)) return end('stopped', 'feature_disabled')
      // before the person's rights, which are a Viewer's there too: they are not why it stops
      if (await isReadOnly(tx, row.projectId)) return end('stopped', 'project_read_only')
      const run = await readRun(tx, row.runId)
      if (!run || run.status !== 'in_progress') return end('stopped', 'run_not_in_progress')
      if (row.costUsd >= row.maxCostUsd) return end('stopped', 'run_cost_limit')
      const readiness = await agentReadiness(tx, row.projectId, { flagOn: true, canFix: false })
      if (!readiness.ready) return end('failed', 'agent_not_ready')
      if (!(await mayOnTests(tx, row.startedBy, row.projectId, 'tests.write'))) return end('failed', 'not_allowed')
      const manage = mayManageRun(run, { userId: row.startedBy }, { manage: await mayOnTests(tx, row.startedBy, row.projectId, 'tests.manage') })
      // an execution recorded meanwhile, given to someone else, or gone is passed over (its turn's job is the next one)
      if (row.position >= row.executionIds.length) return end('finished', null)
      const execution = await readExecution(tx, row.executionIds[row.position] as string)
      const runnable = execution !== null && execution.runId === row.runId && execution.result === 'untested' && (manage || execution.testerId === null || execution.testerId === row.startedBy)
      if (!execution || !runnable) {
        const ended = await advanceInTx(env, tx, ctx, row, row.position)
        return ended ? { kind: 'ended', row: ended } : { kind: 'skip' }
      }
      if (await usesRealData(tx, execution.caseId)) {
        await updateTestExecution(tx, env.tests(), agentActorOf({ startedBy: row.startedBy, row }), execution.id, { version: execution.version, result: 'blocked', comment: BLOCKED_COMMENTS.realData() }, { manage }, { ownWords: true })
        const ended = await advanceInTx(env, tx, ctx, row, row.position)
        return ended ? { kind: 'ended', row: ended } : { kind: 'skip' }
      }
      const at = new Date(env.now())
      const maxCostUsd = Math.max(0.01, Math.min(env.config.executionMaxCostUsd, row.maxCostUsd - row.costUsd))
      await lockOrgAgentJobs(tx)
      if (await budgetEnded(tx, { userId: row.startedBy, work: 'specs' })) return end('stopped', SPEC_AGENT_BUDGET_ENDED)
      const { spend } = await askDay(tx, env.orgDailyCostUsd, maxCostUsd, at.getTime(), testRunHolds(row))
      if (!spend.allowed) {
        if (!spend.held) return end('stopped', 'run_cost_limit')
        await ctx.queue.enqueue({ kind: EXECUTION_JOB, payload: { agentRunId, position, ...(again ? { again } : {}) }, dedupeKey: `test-agent-run:${agentRunId}:${position}:room:${at.getTime()}`, maxAttempts: EXECUTION_MAX_ATTEMPTS, runAt: new Date(at.getTime() + ROOM_AGAIN_MS) }, tx)
        return { kind: 'skip' }
      }
      await tx.named('tests.agent_run_turn')`
        update test_agent_runs set status = 'running', started_at = coalesce(started_at, ${at}), current_execution_id = ${execution.id}, turn_started_at = ${at},
          turn_evidence = '{}', turn_recorded = false, updated_at = ${at}
        where org_id = ${tx.orgId} and id = ${row.id}`
      const deadline = at.getTime() + env.config.executionTimeoutMs + WATCHDOG_GRACE_MS
      await ctx.queue.enqueue(
        {
          kind: WATCHDOG_JOB,
          payload: { agentRunId, position, deadline, ...(again ? { again } : {}) },
          dedupeKey: `test-agent-run-watchdog:${agentRunId}:${position}:${again ? 'again:' : ''}${line === null ? '' : `line:${line}:`}${ctx.attempt}`,
          maxAttempts: 3,
          runAt: new Date(at.getTime() + WATCH_EVERY_MS),
        },
        tx,
      )
      row = (await readAgentRun(tx, agentRunId)) as AgentRunRow
      const [names] = await tx.named('tests.agent_run_names')<{ orgSlug: string; projectKey: string }>`
        select o.slug as "orgSlug", p.key as "projectKey" from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${row.projectId}`
      const facts = narrowFacts(await projectRunnerFacts(tx, row.projectId, opensOnDemand(env.flagEnabled, orgId)), scope?.startedBy === row.startedBy ? scope.scope : null)
      const variant = run.variant ? variantWords((await projectVariants(tx, row.projectId)).dimensions, run.variant) : null
      const { instructions: skill, skillId } = await runTestsInstructions(tx, row.projectId)
      // LRN-2: one use for the run, whatever number of test cases it has
      if (skillId) await recordUses(tx, { projectId: row.projectId, way: 'test', useId: row.id, userId: row.startedBy, at: row.createdAt }, [skillId])
      const testAccounts = await testAccountsForTurn(tx, env.keys, row.projectId)
      return {
        kind: 'go',
        row,
        execution,
        startedBy: row.startedBy as string,
        organisation: names?.orgSlug ?? '',
        projectKey: names?.projectKey ?? '',
        workspaceId: facts.workspaceId,
        ownerUserId: facts.ownerUserId,
        repositoryIds: facts.repositoryIds,
        workspaceRepositoryIds: facts.workspaceRepositoryIds,
        readingIds: facts.readingIds,
        workspaceReadingIds: facts.workspaceReadingIds,
        accessKey: facts.accessKey,
        maxCostUsd,
        again,
        variant,
        skill,
        ...(testAccounts ? { testAccounts } : {}),
      }
    },
    { name: 'tests.agent_run.execution' },
  )
  if (one.kind === 'ended') return logEnded(env, one.row)
  if (one.kind !== 'go') return
  await runTurn(env, ctx, one)
}

/** BRN-4: the person who started the run, and what they may have the agent read (null scope: every repository). */
async function runScopeOf(env: TestAgentEnv, orgId: string, agentRunId: string): Promise<{ startedBy: string; scope: PersonScope | null } | null> {
  if (!env.personScope) return null
  const row = await env.db.withOrg(orgId, (tx) => readAgentRun(tx, agentRunId), { name: 'tests.agent_run.scope_run' })
  if (!row || FINAL.has(row.status) || !row.startedBy) return null
  return { startedBy: row.startedBy, scope: await env.personScope({ orgId, projectId: row.projectId, userId: row.startedBy }) }
}

/**
 * The **Run tests** skill's instructions for a turn (TST-4.3): the project's copy of `builtin/run-tests` (its team's own
 * rules, as an Editor changed them), else the text this release ships (a project made before the skill shipped, or
 * one whose copy was deleted: the rules of running a case never go away). Its front matter is left out. `skillId`: the copy, when it is used.
 */
export async function runTestsInstructions(tx: OrgTx, projectId: string): Promise<{ instructions: string; skillId: string | null }> {
  const [copy] = await tx.named('tests.agent_run_skill')<{ id: string; markdown: string }>`
    select id, markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill' and skill_source = ${RUN_TESTS_SOURCE} and deleted_at is null
    order by created_at, id limit 1`
  const own = copy ? skillInstructionsOf(copy.markdown) : ''
  return own ? { instructions: own, skillId: copy!.id } : { instructions: skillInstructionsOf(shippedSkillOf(RUN_TESTS_SOURCE)?.markdown ?? ''), skillId: null }
}

/** Ends the agent run on the last attempt, or at once when no other try can help; else fails the PLT-02 job to be tried again. */
async function unreachable(env: TestAgentEnv, ctx: JobContext, turn: Turn, err: unknown, detail: string): Promise<void> {
  if (isUnreachableForGood(err) || ctx.attempt >= ctx.maxAttempts) {
    await endRun(env, turn.row.orgId, turn.row.id, 'failed', unreachableCode(err), detail)
    return
  }
  ctx.log.warn('Agent run: the runner could not be reached, the job is tried again', { event: 'tests.agent_run.runner_retry', agent_run_id: turn.row.id, org_id: turn.row.orgId, attempt: ctx.attempt, detail })
  throw err
}

/** The project's agent workspace and repositories, as a turn needs them. */
export interface TurnRepositories {
  workspaceId: string | null
  ownerUserId: string | null
  repositoryIds: string[]
  /** RPO-5.1: the project's repositories that are opened on demand. */
  readingIds: string[]
  workspaceReadingIds: string[]
  workspaceRepositoryIds: string[]
  /** BRN-4: the agent workspace of only the repositories the person who started the run may read (null: the project's). */
  accessKey: string | null
}

/** The agent workspace a turn runs in: the project's (made when it has none), or the one of only what the person may read. Null: the project has no owner to make it for. */
export async function turnWorkspace(env: Pick<TestAgentEnv, 'db' | 'logger' | 'runners'>, of: { orgId: string; projectId: string }, turn: TurnRepositories, ids: Record<string, string>): Promise<string | null> {
  if (turn.workspaceId && !turn.accessKey) {
    const workspaceId = await followProjectRepositories(env.runners, env.logger, of.orgId, turn.workspaceId, turn, ids)
    if (workspaceId) return workspaceId
  }
  if (!turn.ownerUserId) return null
  const made = { orgId: of.orgId, ownerUserId: turn.ownerUserId, specProjectId: of.projectId, repositoryIds: turn.repositoryIds, readingRepositoryIds: turn.readingIds }
  // BRN-4: the agent workspace of only the repositories the person who started the run may read
  if (turn.accessKey) return (await env.runners.createAgentWorkspace({ ...made, accessKey: turn.accessKey })).id
  const { id } = await env.runners.createAgentWorkspace(made)
  await env.db.withOrg(of.orgId, (tx) => tx.named('tests.agent_run.keep_workspace')`update spec_projects set agent_workspace_id = ${id} where org_id = ${tx.orgId} and id = ${of.projectId}`, { name: 'tests.agent_run.keep_workspace' })
  return id
}

/**
 * Before the first page of a run or a session: a host that an admin allowed a moment ago is unknown to a workspace that runs
 * since before, and every case would end Blocked. Others may work in it for longer: then the run goes on with the old list.
 */
export async function takeNewNetwork(env: Pick<TestAgentEnv, 'logger' | 'runners'>, orgId: string, workspaceId: string, ids: Record<string, string>): Promise<void> {
  const network = await env.runners.renewAgentNetwork(orgId, workspaceId)
  if (network === 'in_use') env.logger.warn("The agent's workspace is in use and keeps the allowed hosts it started with", { event: 'tests.agent_run.old_network', org_id: orgId, workspace_id: workspaceId, ...ids })
}

/** TIM-4: a place for the turn, or null: it waits in line as a run that has not begun, or stands between two test cases. */
async function placeForRun(env: TestAgentEnv, turn: Turn, workspaceId: string): Promise<Place | null> {
  const { row } = turn
  return placeOrRest(
    { ...env, line: env.runners.line },
    row.orgId,
    workspaceId,
    {
      subject: testSubject(row.id),
      kind: 'test',
      rank: 2,
      userId: turn.startedBy,
      projectId: row.projectId,
      resume: { kind: EXECUTION_JOB, payload: { agentRunId: row.id, position: row.position, line: Math.floor(env.now() / 1000), ...(turn.again ? { again: true } : {}) }, maxAttempts: EXECUTION_MAX_ATTEMPTS },
      reason: 'platform_call',
      actor: { type: 'system', id: 'platform:specs-test-agent' },
    },
    async (tx) => {
      const current = await readAgentRun(tx, row.id, { lock: true })
      if (!current || !isTurnOf(current, turn)) return false
      const isNew = row.position === 0 && !turn.again
      await tx.named('tests.agent_run_waits')`
        update test_agent_runs set status = case when ${isNew} then 'queued' else status end, started_at = case when ${isNew} then null else started_at end,
          current_execution_id = null, turn_started_at = null, updated_at = ${new Date(env.now())}
        where org_id = ${tx.orgId} and id = ${row.id}`
      return true
    },
  )
}

/** Whether the run stands in line, or has its place and is on its way to its workspace: then nobody has lost its turn. */
async function waitsOrStarts(tx: OrgTx, agentRunId: string): Promise<boolean> {
  const place = await whereInLine(tx, testSubject(agentRunId))
  return place !== null && place.begunAt === null
}

async function runTurn(env: TestAgentEnv, ctx: JobContext, turn: Turn): Promise<void> {
  const { row } = turn
  let workspaceId: string
  try {
    const found = await turnWorkspace(env, row, turn, { agent_run_id: row.id })
    if (found === null) return void (await endRun(env, row.orgId, row.id, 'failed', 'runner_unavailable', 'no_project_owner'))
    workspaceId = found
    if (row.position === 0) await takeNewNetwork(env, row.orgId, workspaceId, { agent_run_id: row.id })
  } catch (err) {
    return unreachable(env, ctx, turn, err, `workspace:${detailOf(err)}`)
  }
  let place: Place | null
  try {
    place = await placeForRun(env, turn, workspaceId)
  } catch (err) {
    return unreachable(env, ctx, turn, err, detailOf(err))
  }
  if (!place) return
  try {
    await runInPlace(env, ctx, turn, workspaceId, place)
  } finally {
    place.stop()
  }
}

/** `runTurn` once its workspace may run: the runner's part of it. */
async function runInPlace(env: TestAgentEnv, ctx: JobContext, turn: Turn, workspaceId: string, place: Place): Promise<void> {
  const { row } = turn
  const target: RunnerCallTarget = { orgId: row.orgId, workspaceId }
  const actingFor = { userId: turn.startedBy }
  let runnerWs: RunnerWorkspace
  try {
    runnerWs = await runnerWorkspaceId(env.runnerCalls, target, { service: SERVICE, actingFor })
  } catch (err) {
    return unreachable(env, ctx, turn, err, detailOf(err))
  }
  if (turn.repositoryIds.length > 0 && ruleTestsOn(env.tests(), row.orgId, turn.startedBy)) {
    // RUL-8: whatever was chosen when it started, the file may name the address as production by now
    let environments: TestEnvironment[] | null
    try {
      environments = await environmentsInWorkspace(env.runnerCalls, target, runnerWs.id, { service: SERVICE, actingFor, timeoutMs: ENVIRONMENTS_CALL_TIMEOUT_MS })
    } catch (err) {
      if (err instanceof RunnerCallError && /workspace not found/i.test(err.message)) forgetRunnerWorkspace(target.workspaceId)
      return unreachable(env, ctx, turn, err, `environments:${detailOf(err)}`)
    }
    if (environments && productionEnvironment(environments, row.environmentUrl, row.browserEnvironment)) return void (await endRun(env, row.orgId, row.id, 'failed', 'production_environment'))
  }
  await env.db.withOrg(row.orgId, (tx) => tx.named('tests.agent_run.workspace')`update test_agent_runs set workspace_id = ${workspaceId} where org_id = ${tx.orgId} and id = ${row.id}`, { name: 'tests.agent_run.workspace' })
  try {
    turn.testData = await env.db.withOrg(row.orgId, (tx) => dataForAgent(tx, env.objects, turn.execution.caseId), { name: 'tests.agent_run.test_data' })
  } catch (err) {
    return unreachable(env, ctx, turn, err, `test_data:${detailOf(err)}`)
  }
  let token: string
  try {
    token = (
      await issueInternalAgentToken(env.db, {
        userId: turn.startedBy,
        orgId: row.orgId,
        projectId: row.projectId,
        scopes: ['specs:read', 'specs:write'],
        ttlSeconds: testTurnTokenSeconds(env.config.executionTimeoutMs),
        now: new Date(env.now()),
        testTurn: { agentRunId: row.id, executionId: turn.execution.id },
      })
    ).accessToken
  } catch (err) {
    return unreachable(env, ctx, turn, err, `token:${detailOf(err)}`)
  }
  let waiting = false
  try {
    await callAndWait(env, ctx, turn, { target, actingFor, runnerWs, token, place, onWait: () => (waiting = true) })
  } finally {
    if (!waiting) await revokeToken(env, row, token)
  }
}

export async function revokeToken(env: TestAgentEnv, row: Pick<AgentRunRow, 'id' | 'orgId'>, token: string): Promise<void> {
  try {
    await revokeInternalAgentToken(env.db, token, new Date(env.now()))
  } catch (err) {
    env.logger.warn('Agent run: the turn\'s token could not be revoked, it expires on its own', { event: 'tests.agent_run.token_revoke_failed', agent_run_id: row.id, org_id: row.orgId, error: err instanceof Error ? err.name : 'error' })
  }
}

export interface RunnerTurn {
  target: RunnerCallTarget
  actingFor: { userId: string }
  runnerWs: RunnerWorkspace
  token: string
  /** TIM-4: its place in the line, until it began. */
  place: Pick<Place, 'began'>
  onWait(): void
}

/** The request of one turn (the prompt built here, never by the runner). */
export function turnRequest(env: Pick<TestAgentEnv, 'config' | 'mcpUrl' | 'idleMs'>, turn: Turn, token: string): SpecTestExecutionRequest {
  const e = turn.execution
  const { prompt, followUp } = buildTestExecutionPrompt({
    organisation: turn.organisation,
    project: turn.projectKey,
    execution: { id: e.id, caseKey: testCaseKey(e.caseNumber), caseTitle: e.caseTitle, preconditions: e.casePreconditions, steps: e.caseSteps },
    environmentUrl: turn.row.environmentUrl,
    browserEnvironment: turn.row.browserEnvironment,
    notes: turn.row.notes,
    testData: turn.testData ?? [],
    variant: turn.variant,
    fileBugs: true,
    minutes: Math.round(env.config.executionTimeoutMs / 60_000),
    skill: turn.skill,
  })
  return {
    runId: turn.row.id,
    executionId: e.id,
    prompt,
    followUp,
    environmentUrl: turn.row.environmentUrl,
    mcp: { url: env.mcpUrl, token },
    fileBugs: true,
    maxCostUsd: Math.round(turn.maxCostUsd * 100) / 100 || 0.01,
    timeoutMs: env.config.executionTimeoutMs,
    // the checkouts folder holds the project's `.nexgile/browser.json` (its test accounts); none without repositories
    ...(turn.repositoryIds.length > 0 ? { workingDirectory: REPOSITORY_MOUNT_ROOT } : {}),
    recording: 'webm',
    ...(env.idleMs ? { idleMs: env.idleMs } : {}),
    // #793: the approval and the values a project admin set (never logged; the runner keeps them for the session only)
    ...(turn.testAccounts ? { testAccounts: turn.testAccounts } : {}),
  }
}

async function callAndWait(env: TestAgentEnv, ctx: JobContext, turn: Turn, rt: RunnerTurn): Promise<void> {
  const { row } = turn
  const request = turnRequest(env, turn, rt.token)
  // the subscription is opened before the call, so the result cannot arrive before it
  const abort = new AbortController()
  const it = env.runnerCalls.subscribeRunner(rt.target, PUSH, { service: SERVICE, actingFor: rt.actingFor, signal: abort.signal })[Symbol.asyncIterator]()
  const first = it.next()
  first.catch(() => {})
  let start: SpecTestExecutionStart
  try {
    const answer = await env.runnerCalls.callRunner<Partial<SpecTestExecutionStart>>(rt.target, 'specs:runTestExecution', [rt.runnerWs.id, request], {
      service: SERVICE,
      actingFor: rt.actingFor,
      timeoutMs: START_CALL_TIMEOUT_MS,
    })
    start = { sessionId: typeof answer?.sessionId === 'string' ? answer.sessionId : null, continued: answer?.continued === true, toolsReachable: answer?.toolsReachable !== false }
  } catch (err) {
    abort.abort()
    if (err instanceof RunnerCallError && err.reason === 'runner_error') {
      if (/workspace not found/i.test(err.message)) forgetRunnerWorkspace(rt.target.workspaceId)
      await endRun(env, row.orgId, row.id, 'failed', 'turn_failed', detailOf(err))
      return
    }
    return unreachable(env, ctx, turn, err, detailOf(err))
  }
  if (!start.toolsReachable || !start.sessionId) {
    // no turn ran: the runner could not reach the Specs tools (the agent could not record a result)
    abort.abort()
    await endRun(env, row.orgId, row.id, 'failed', 'runner_unavailable', 'tools_unreachable')
    await releaseAndClose(env, row, rt, turn.execution.id, true)
    return
  }
  await rt.place.began()
  await sayAlive(env, turn)
  ctx.log.info('Agent run turn started', { event: 'tests.agent_run.turn_started', agent_run_id: row.id, org_id: row.orgId, position: row.position, attempt: ctx.attempt, continued: start.continued })
  rt.onWait()
  trackWait(
    waitForResult(env, turn, rt, { it, first, abort })
      .catch(async (err) => {
        env.logger.error('Agent run wait failed', { event: 'tests.agent_run.wait_failed', agent_run_id: row.id, org_id: row.orgId, error: err instanceof Error ? err.name : 'error' })
        // nobody waits for the result any more: the run says so now, not at the watchdog's time (which ends it when this fails too)
        await cancelTurn(env, row, rt)
        await endRun(env, row.orgId, row.id, 'failed', 'lost', `wait:${detailOf(err)}`).catch(() => {})
      })
      .finally(() => revokeToken(env, row, rt.token)),
  )
}

// ── the wait ────────────────────────────────────────────────────────────────

interface Subscription {
  it: AsyncIterator<unknown>
  first: Promise<IteratorResult<unknown>>
  abort: AbortController
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))

/** Tells the runner to stop the run's turn (best effort; the turn's own limits stop it anyway). */
export async function cancelTurn(env: TestAgentEnv, row: Pick<AgentRunRow, 'id' | 'orgId'>, rt: Pick<RunnerTurn, 'target' | 'actingFor' | 'runnerWs'>): Promise<void> {
  try {
    await env.runnerCalls.callRunner(rt.target, 'specs:cancelTestExecution', [rt.runnerWs.id, row.id], { service: SERVICE, actingFor: rt.actingFor, wake: false, timeoutMs: 10_000 })
  } catch (err) {
    env.logger.info('Agent run: the runner was not told to stop the turn', { event: 'tests.agent_run.cancel_unsent', agent_run_id: row.id, org_id: row.orgId, detail: detailOf(err) })
  }
}

/** Deletes the turn's files on the runner and, when the agent run ended, closes its session there (best effort). */
export async function releaseAndClose(env: TestAgentEnv, row: Pick<AgentRunRow, 'id' | 'orgId'>, rt: Pick<RunnerTurn, 'target' | 'actingFor' | 'runnerWs'>, executionId: string, close: boolean): Promise<void> {
  const opts = { service: SERVICE, actingFor: rt.actingFor, wake: false, timeoutMs: 10_000 }
  try {
    await env.runnerCalls.callRunner(rt.target, 'specs:releaseTestExecutionEvidence', [rt.runnerWs.id, { runId: row.id, executionId }], opts)
  } catch (err) {
    env.logger.info('Agent run: the runner kept the turn\'s files (they go with its session)', { event: 'tests.agent_run.release_failed', agent_run_id: row.id, org_id: row.orgId, detail: detailOf(err) })
  }
  if (!close) return
  try {
    await env.runnerCalls.callRunner(rt.target, 'specs:closeTestRun', [rt.runnerWs.id, row.id], opts)
  } catch (err) {
    env.logger.info('Agent run: the runner\'s session was not closed (it closes when idle)', { event: 'tests.agent_run.close_failed', agent_run_id: row.id, org_id: row.orgId, detail: detailOf(err) })
  }
}

/**
 * Writes that this instance waits for the turn (`updated_at`), so that the watchdog does not take it for lost. A
 * database that does not answer is no reason to end anything: the next one says it again.
 */
async function sayAlive(env: TestAgentEnv, turn: Turn): Promise<void> {
  const { row } = turn
  try {
    await env.db.withOrg(
      row.orgId,
      (tx) => tx.named('tests.agent_run_alive')`
        update test_agent_runs set updated_at = ${new Date(env.now())}
        where org_id = ${tx.orgId} and id = ${row.id} and status = 'running' and current_execution_id = ${turn.execution.id}`,
      { name: 'tests.agent_run.alive' },
    )
  } catch (err) {
    if (!isDbUnavailable(err)) throw err
    logAway(env, row, err)
  }
}

type Interrupt = { status: EndStatus; code: TestAgentRunError | null } | null

async function waitForResult(env: TestAgentEnv, turn: Turn, rt: RunnerTurn, sub: Subscription): Promise<void> {
  const { row } = turn
  const executionId = turn.execution.id
  const pollMs = env.waitPollMs ?? 2_000
  const flagPollMs = env.flagPollMs ?? 10_000
  let deadline = Date.now() + env.config.executionTimeoutMs + WAIT_GRACE_MS
  let lastFlag = Date.now()
  const aliveEveryMs = env.aliveEveryMs ?? ALIVE_EVERY_MS
  let lastAlive = Date.now()
  let next = sub.first
  let canceled = false
  try {
    for (;;) {
      const left = deadline - Date.now()
      if (left <= 0) {
        if (canceled) {
          // stopped and the runner did not hand its result back: its files go with its session
          await releaseAndClose(env, row, rt, executionId, true)
          return
        }
        await cancelTurn(env, row, rt)
        await recordBlocked(env, turn, BLOCKED_COMMENTS.timeout(Math.round(env.config.executionTimeoutMs / 60_000)))
        await endRun(env, row.orgId, row.id, 'failed', 'lost', 'no_answer')
        await releaseAndClose(env, row, rt, executionId, true)
        return
      }
      const step = await Promise.race([
        next.then(
          (r) => ({ type: 'value' as const, r }),
          (e: unknown) => ({ type: 'error' as const, e }),
        ),
        sleep(Math.min(pollMs, left)).then(() => ({ type: 'tick' as const })),
      ])
      if (step.type === 'value') {
        if (step.r.done) {
          await endRun(env, row.orgId, row.id, 'failed', 'lost', 'subscription_closed')
          return
        }
        const result = specTestExecutionResultOf(step.r.value)
        if (!result || result.runId !== row.id || result.executionId !== executionId) {
          next = sub.it.next()
          continue
        }
        sub.abort.abort()
        await processResult(env, turn, rt, result)
        return
      }
      if (step.type === 'error') {
        await cancelTurn(env, row, rt)
        await endRun(env, row.orgId, row.id, 'failed', 'lost', detailOf(step.e))
        await releaseAndClose(env, row, rt, executionId, true)
        return
      }
      if (canceled) continue
      if (Date.now() - lastAlive >= aliveEveryMs) {
        await sayAlive(env, turn)
        lastAlive = Date.now()
      }
      let interrupt: Interrupt | 'moved' | undefined
      try {
        interrupt = await interruptOf(env, turn, Date.now() - lastFlag >= flagPollMs)
      } catch (err) {
        if (!isDbUnavailable(err)) throw err
        // the agent works on, and its result must find somebody who waits for it (#1288)
        logAway(env, row, err)
        continue
      }
      if (Date.now() - lastFlag >= flagPollMs) lastFlag = Date.now()
      if (interrupt === 'moved') return
      if (interrupt !== undefined) {
        // Stop, the kill switch, the test run deleted or ended, or a project that can only be read: the turn stops, and its result (canceled) still
        // comes with the evidence so far; the wait takes it for a little while, then lets go
        if (interrupt) await endRun(env, row.orgId, row.id, interrupt.status, interrupt.code)
        await cancelTurn(env, row, rt)
        canceled = true
        deadline = Math.min(deadline, Date.now() + CANCEL_WAIT_MS)
      }
    }
  } finally {
    sub.abort.abort()
    void sub.it.return?.().catch(() => {})
  }
}

/** Whether the (running) agent run is still on this very turn: the same execution, begun at the same moment. */
function isTurnOf(current: AgentRunRow, turn: Pick<Turn, 'row' | 'execution'>): boolean {
  return current.status === 'running' && current.currentExecutionId === turn.execution.id && current.turnStartedAt?.getTime() === turn.row.turnStartedAt?.getTime()
}

/**
 * What stops the turn now: `undefined` nothing; `null` the agent run already ended (Stop); `'moved'` the watchdog took
 * this turn for lost and the run goes on without it, with the runner's session of another turn; else how to end it (the
 * kill switch, read when `flags` is true; the test run deleted or no longer In progress; the system of the project switched off).
 */
async function interruptOf(env: TestAgentEnv, turn: Turn, flags: boolean): Promise<Interrupt | 'moved' | undefined> {
  const { row } = turn
  const now = await env.db.withOrg(
    row.orgId,
    async (tx) => {
      const current = await readAgentRun(tx, row.id)
      const run = current ? await readRun(tx, current.runId) : null
      return { current, runLive: run !== null && run.status === 'in_progress', readOnly: await isReadOnly(tx, row.projectId) }
    },
    { name: 'tests.agent_run.status' },
  )
  if (!now.current || FINAL.has(now.current.status)) return null
  if (!isTurnOf(now.current, turn)) return 'moved'
  if (now.readOnly) return { status: 'stopped', code: 'project_read_only' }
  if (!now.runLive) return { status: 'stopped', code: 'run_not_in_progress' }
  if (flags) {
    const who = { orgId: row.orgId, userId: turn.startedBy }
    if (!env.flagEnabled('specs.tests_agent', who) || !env.flagEnabled('specs.tests', who)) return { status: 'stopped', code: 'feature_disabled' }
  }
  return undefined
}

/** A test agent turn's actor: the person who started the agent run, source `agent`, the agent run as its reference. */
const agentActorOf = (turn: Pick<Turn, 'startedBy' | 'row'>): TestsActor => ({ userId: turn.startedBy, source: 'agent', sourceRef: testAgentSourceRef({ agentRunId: turn.row.id }) })

/**
 * Records the turn's execution Blocked with `comment` when it is still Untested, its run In progress, and the person
 * who started the agent run may still record it (else nothing). Returns whether it recorded.
 */
async function recordBlocked(env: TestAgentEnv, turn: Turn, comment: string): Promise<boolean> {
  const { row } = turn
  try {
    return await asked(env, row, () =>
      env.db.withOrg(
        row.orgId,
        async (tx) => {
          const e = await readExecution(tx, turn.execution.id, { forUpdate: true })
          if (!e || e.result !== 'untested' || e.runStatus !== 'in_progress') return false
          if (!(await mayOnTests(tx, turn.startedBy, e.projectId, 'tests.write'))) return false
          const manage = await mayOnTests(tx, turn.startedBy, e.projectId, 'tests.manage')
          if (!manage && e.runOwnerId !== turn.startedBy && e.testerId !== null && e.testerId !== turn.startedBy) return false
          await updateTestExecution(tx, env.tests(), agentActorOf(turn), e.id, { version: e.version, result: 'blocked', comment, ...(await testTurnStart(tx, { agentRunId: row.id, executionId: e.id })) }, { manage }, { ownWords: true })
          return true
        },
        { userId: turn.startedBy, name: 'tests.agent_run.blocked' },
      ),
    )
  } catch (err) {
    env.logger.warn('Agent run: the execution could not be recorded Blocked', { event: 'tests.agent_run.blocked_failed', agent_run_id: row.id, org_id: row.orgId, detail: detailOf(err) })
    return false
  }
}

const usd = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, 1_000_000) : 0)

/** The turn's result (see the file comment). */
async function processResult(env: TestAgentEnv, turn: Turn, rt: RunnerTurn, result: SpecTestExecutionResult): Promise<void> {
  const { row } = turn
  const executionId = turn.execution.id
  const cost = usd(result.usage?.costUsd)
  // the cost first, whatever happened to the agent run meanwhile; one turn runs at a time, so it is added to what the
  // run had cost when the turn started (written twice, it counts once)
  const now = await asked(env, row, () =>
    env.db.withOrg(
      row.orgId,
      async (tx) => {
        await tx.named('tests.agent_run_cost')`
          update test_agent_runs set cost_usd = greatest(cost_usd, ${row.costUsd + cost}), updated_at = now() where org_id = ${tx.orgId} and id = ${row.id}`
        return readAgentRun(tx, row.id)
      },
      { name: 'tests.agent_run.cost' },
    ),
  )
  const onIt = now !== null && isTurnOf(now, turn)
  // the watchdog took this turn for lost meanwhile: the run, and its session on the runner, belong to another turn
  if (now?.status === 'running' && !onIt) return
  const recorded = result.recorded || (now?.currentExecutionId === executionId && now.turnRecorded)
  // what the turn saw belongs to the result that it left, never to one that a person recorded meanwhile
  let isItsResult = recorded
  let failed: { code: TestAgentRunError; detail: string } | null = null
  if (!recorded && onIt) {
    if (result.kind === 'error' && result.error === 'timeout') isItsResult = await recordBlocked(env, turn, BLOCKED_COMMENTS.timeout(Math.round(env.config.executionTimeoutMs / 60_000)))
    else if (result.kind === 'error' && result.error === 'cost_limit') isItsResult = await recordBlocked(env, turn, BLOCKED_COMMENTS.cost(turn.maxCostUsd))
    else if (result.kind === 'done') isItsResult = await recordBlocked(env, turn, BLOCKED_COMMENTS.noRecord())
    else if (result.error === 'tools_unreachable' || result.error === 'browser_unavailable') failed = { code: 'runner_unavailable', detail: result.error }
    else if (result.detail === SPEC_AGENT_BUDGET_ENDED) failed = { code: SPEC_AGENT_BUDGET_ENDED, detail: SPEC_AGENT_BUDGET_ENDED }
    else failed = { code: 'turn_failed', detail: result.error ?? 'turn_failed' }
  }
  const names = now?.currentExecutionId === executionId ? now.turnEvidence : []
  const stored = isItsResult ? await storeEvidence(env, turn, rt, result.evidence ?? [], names) : { stored: 0, skipped: 0 }
  env.logger.info('Agent run turn ended', {
    event: 'tests.agent_run.turn_ended',
    agent_run_id: row.id,
    org_id: row.orgId,
    position: row.position,
    kind: result.kind,
    ...(result.error ? { error: result.error } : {}),
    recorded,
    evidence_stored: stored.stored,
    evidence_skipped: stored.skipped,
    cost_usd: cost,
    tool_calls: Number.isFinite(result.usage?.toolCalls) ? result.usage.toolCalls : 0,
  })
  let close = true
  if (failed) {
    await endRun(env, row.orgId, row.id, 'failed', failed.code, failed.detail)
  } else if (onIt) {
    const ended = await asked(env, row, () =>
      env.db.withOrg(
        row.orgId,
        async (tx) => {
          const current = await readAgentRun(tx, row.id, { lock: true })
          if (!current || current.status !== 'running' || current.currentExecutionId !== executionId) return null
          return advanceInTx(env, tx, null, current, current.position)
        },
        { name: 'tests.agent_run.advance' },
      ),
    )
    if (ended) logEnded(env, ended)
    // the session stays for the next execution (its page and sign-ins) unless the agent run ended
    close = ended !== null
  }
  await releaseAndClose(env, row, rt, executionId, close)
}

// ── evidence ────────────────────────────────────────────────────────────────

/** The first bytes each evidence format starts with. */
const MAGIC: Readonly<Record<string, (b: Uint8Array) => boolean>> = {
  'video/webm': (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  'image/gif': (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38,
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
}

/** Which of the turn's files become evidence: those the agent named (else the runner's own recording), and the final screenshot. */
export function evidenceToStore(files: readonly SpecTestExecutionEvidence[], named: readonly string[]): SpecTestExecutionEvidence[] {
  const recordings = files.filter((f) => f.kind === 'recording')
  const wanted = new Set(named)
  const picked = wanted.size > 0 ? recordings.filter((f) => wanted.has(f.name)) : recordings.slice(0, 1)
  return [...picked, ...files.filter((f) => f.kind === 'screenshot')]
}

/** Stores the turn's evidence on its execution when the execution has a result (see the file comment). */
async function storeEvidence(env: TestAgentEnv, turn: Turn, rt: RunnerTurn, files: readonly SpecTestExecutionEvidence[], named: readonly string[]): Promise<{ stored: number; skipped: number }> {
  const { row } = turn
  const executionId = turn.execution.id
  const out = { stored: 0, skipped: 0 }
  const wanted = evidenceToStore(files, named)
  if (wanted.length === 0) return out
  // only an execution that has a result now (the agent's, or Blocked) in a run that is not Completed, of a project that can be written
  const open = await asked(env, row, () =>
    env.db.withOrg(
      row.orgId,
      async (tx) => {
        const e = await readExecution(tx, executionId)
        return e !== null && e.result !== 'untested' && e.runStatus !== 'completed' && !(await isReadOnly(tx, row.projectId)) ? await evidenceCountOf(tx, executionId) : null
      },
      { name: 'tests.agent_run.evidence_open' },
    ),
  )
  if (open === null) return out
  let room = ATTACHMENT_LIMITS.perTestExecution - open
  const caseKey = testCaseKey(turn.execution.caseNumber)
  for (const file of wanted) {
    const type = file.contentType
    if (room <= 0 || !isEvidenceAttachmentType(type) || !MAGIC[type] || !Number.isSafeInteger(file.bytes) || file.bytes <= 0 || file.bytes > attachmentMaxBytes(type)) {
      out.skipped++
      env.logger.info('Agent run: an evidence file was left out', { event: 'tests.agent_run.evidence_skipped', agent_run_id: row.id, org_id: row.orgId, reason: room <= 0 ? 'limit' : file.bytes > attachmentMaxBytes(type) ? 'too_large' : 'type', bytes: file.bytes })
      continue
    }
    try {
      const ok = await storeOne(env, turn, rt, file, `${caseKey}-${file.name}`)
      if (ok) {
        out.stored++
        room--
      } else out.skipped++
    } catch (err) {
      out.skipped++
      env.logger.warn('Agent run: an evidence file could not be stored', { event: 'tests.agent_run.evidence_failed', agent_run_id: row.id, org_id: row.orgId, detail: detailOf(err) })
    }
  }
  return out
}

/** Reads one file from the runner in parts into PLT-17, then adds its attachment; false when it was refused on the way. */
async function storeOne(env: TestAgentEnv, turn: Turn, rt: RunnerTurn, file: SpecTestExecutionEvidence, name: string): Promise<boolean> {
  const { row } = turn
  const executionId = turn.execution.id
  const chunkBytes = Math.min(env.evidenceChunkBytes ?? SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES, SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES)
  const read = async (offset: number): Promise<{ bytes: Uint8Array; chunk: SpecTestExecutionEvidenceChunk }> => {
    const chunk = await env.runnerCalls.callRunner<SpecTestExecutionEvidenceChunk>(
      rt.target,
      'specs:testExecutionEvidence',
      [rt.runnerWs.id, { runId: row.id, executionId, name: file.name, offset, maxBytes: chunkBytes }],
      { service: SERVICE, actingFor: rt.actingFor, wake: false, timeoutMs: 60_000 },
    )
    if (!chunk || typeof chunk.data !== 'string' || chunk.offset !== offset || !Number.isSafeInteger(chunk.totalBytes)) throw new RunnerCallError('runner_error', 'bad evidence chunk', 'bad_chunk')
    const bytes = new Uint8Array(Buffer.from(chunk.data, 'base64'))
    if (bytes.byteLength !== chunk.bytes || chunk.totalBytes !== file.bytes || offset + bytes.byteLength > file.bytes) throw new RunnerCallError('runner_error', 'bad evidence chunk', 'bad_size')
    if (bytes.byteLength === 0 && !chunk.done) throw new RunnerCallError('runner_error', 'empty evidence chunk', 'empty_chunk')
    return { bytes, chunk }
  }
  const head = await read(0)
  if (!MAGIC[file.contentType]?.(head.bytes)) {
    env.logger.warn('Agent run: an evidence file is not what it says it is', { event: 'tests.agent_run.evidence_refused', agent_run_id: row.id, org_id: row.orgId, content_type: file.contentType })
    return false
  }
  let offset = head.bytes.byteLength
  let done = head.chunk.done
  let first: Uint8Array | null = head.bytes
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (first) {
        controller.enqueue(first)
        first = null
        if (done) controller.close()
        return
      }
      if (done) return controller.close()
      const part = await read(offset)
      offset += part.bytes.byteLength
      done = part.chunk.done
      if (part.bytes.byteLength > 0) controller.enqueue(part.bytes)
      if (done) {
        if (offset !== file.bytes) controller.error(new RunnerCallError('runner_error', 'evidence ended early', 'short_file'))
        else controller.close()
      }
    },
  })
  const id = Bun.randomUUIDv7()
  let object: Awaited<ReturnType<TestAgentEnv['objects']['putFromServer']>>
  try {
    object = await env.objects.putFromServer({ orgId: row.orgId, class: 'spec_attachment', fileName: name, contentType: file.contentType, body, createdBy: turn.startedBy, ownerRef: `spec_attachment:${id}` })
  } catch (err) {
    if (err instanceof ApiError && err.code === 'quota_exceeded') {
      env.logger.info('Agent run: an evidence file was left out (storage quota)', { event: 'tests.agent_run.evidence_skipped', agent_run_id: row.id, org_id: row.orgId, reason: 'quota_exceeded', bytes: file.bytes })
      return false
    }
    throw err
  }
  if (object.sizeBytes !== file.bytes) {
    await env.db.withOrg(row.orgId, (tx) => env.objects.delete(tx, row.orgId, object.id), { name: 'tests.agent_run.evidence_drop' })
    throw new RunnerCallError('runner_error', 'evidence size changed', 'size_mismatch')
  }
  return env.db.withOrg(
    row.orgId,
    async (tx) => {
      // as an upload: the execution and its run locked first; not once Completed, reset to Untested or full
      const e = await readExecution(tx, executionId, { forUpdate: true })
      if (!e || e.result === 'untested' || e.runStatus === 'completed' || (await evidenceCountOf(tx, executionId)) >= ATTACHMENT_LIMITS.perTestExecution) {
        await env.objects.delete(tx, row.orgId, object.id)
        return false
      }
      const actor = { userId: turn.startedBy, source: 'agent' as const }
      await addServerEvidence(tx, env.tests().audit, { id, projectId: e.projectId, executionId, name, contentType: file.contentType, sizeBytes: object.sizeBytes, sha256: object.sha256 ?? '', objectId: object.id }, actor)
      await recordEvidenceChange(tx, executionId, actor, true, new Date(env.now()))
      return true
    },
    { userId: turn.startedBy, name: 'tests.agent_run.evidence' },
  )
}

// ── the watchdog ────────────────────────────────────────────────────────────

async function watchdog(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = testAgentEnv()
  const agentRunId = String(payload.agentRunId ?? '')
  const position = Number.isInteger(payload.position) ? Number(payload.position) : -1
  const orgId = ctx.orgId
  if (!orgId || !UUID.test(agentRunId) || position < 0) return
  const again = payload.again === true
  const planned = typeof payload.deadline === 'number' ? payload.deadline : 0
  const silentSince = typeof payload.silentSince === 'number' ? payload.silentSince : null
  const nowMs = ctx.now().getTime()
  const lost = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readAgentRun(tx, agentRunId, { lock: true })
      if (!row || row.status !== 'running' || row.position !== position) return null
      // this job's last attempt took the turn for lost and did not come to its end
      if (!row.currentExecutionId) return (await waitsOrStarts(tx, row.id)) ? null : row
      // a later attempt of the same turn started after this watchdog was set: its own deadline counts
      const due = Math.max(planned, row.turnStartedAt ? row.turnStartedAt.getTime() + env.config.executionTimeoutMs + WATCHDOG_GRACE_MS : 0)
      const look = nextLook({ nowMs, due, turnStartedMs: row.turnStartedAt?.getTime() ?? null, aliveMs: row.updatedAt.getTime(), silentSince })
      if (look === null) {
        // nobody's turn from here on: a result that still comes counts no more, and a wait that lives after all lets go
        await tx.named('tests.agent_run_turn_lost')`
          update test_agent_runs set current_execution_id = null, updated_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${row.id}`
        return row
      }
      await ctx.queue.enqueue(
        {
          kind: WATCHDOG_JOB,
          payload: { agentRunId, position, deadline: due, ...(again ? { again } : {}), ...(look.silentSince === null ? {} : { silentSince: look.silentSince }) },
          dedupeKey: `test-agent-run-watchdog:${agentRunId}:${position}:${again ? 'again:' : ''}at:${look.at}`,
          maxAttempts: 3,
          runAt: new Date(look.at),
        },
        tx,
      )
      return null
    },
    { name: 'tests.agent_run.watchdog' },
  )
  const lostExecutionId = lost?.executionIds[position]
  if (!lost || !lostExecutionId) return
  // the runner first: what is left of the lost turn is stopped, so that the next one finds a session of its own
  if (lost.workspaceId && lost.startedBy) {
    const target = { orgId, workspaceId: lost.workspaceId }
    const actingFor = { userId: lost.startedBy }
    const ws = await runnerWorkspaceId(env.runnerCalls, target, { service: SERVICE, actingFor, wake: false }).catch(() => null)
    if (ws) {
      await cancelTurn(env, lost, { target, actingFor, runnerWs: ws })
      await releaseAndClose(env, lost, { target, actingFor, runnerWs: ws }, lostExecutionId, true)
    }
  }
  const after = await env.db.withOrg(
    orgId,
    async (tx): Promise<{ went: 'on' | 'again' | 'ended'; row: AgentRunRow } | null> => {
      const row = await readAgentRun(tx, agentRunId, { lock: true })
      if (!row || row.status !== 'running' || row.position !== position || row.currentExecutionId) return null
      const execution = await readExecution(tx, lostExecutionId)
      if (row.turnRecorded || (execution !== null && execution.result !== 'untested')) {
        const ended = await advanceInTx(env, tx, ctx, row, position)
        return ended ? { went: 'ended', row: ended } : { went: 'on', row }
      }
      if (again) {
        const ended = await endInTx(env, tx, row, 'failed', 'lost')
        return ended ? { went: 'ended', row: ended } : null
      }
      await ctx.queue.enqueue(
        { kind: EXECUTION_JOB, payload: { agentRunId, position, again: true }, dedupeKey: `test-agent-run:${agentRunId}:${position}:again`, maxAttempts: EXECUTION_MAX_ATTEMPTS },
        tx,
      )
      return { went: 'again', row }
    },
    { name: 'tests.agent_run.lost' },
  )
  if (!after) return
  if (after.went === 'ended') return logEnded(env, after.row, 'watchdog')
  env.logger.warn('Agent run: nobody waited for a turn any more; the run goes on', { event: 'tests.agent_run.turn_lost', agent_run_id: agentRunId, org_id: orgId, position, again: after.went === 'again' })
}

/**
 * When the watchdog looks at a running turn again, or null: the turn is lost. Until the wait has said once that it is
 * there (`aliveMs` after the turn's start), the turn's own job still works on it (it wakes the workspace, and is tried
 * again when its instance goes), so only the deadline counts. One silent look is not enough: a database that was away
 * for a while kept the waiting instance from writing, and it writes again within seconds.
 */
export function nextLook(of: { nowMs: number; due: number; turnStartedMs: number | null; aliveMs: number; silentSince: number | null }): { at: number; silentSince: number | null } | null {
  if (of.nowMs >= of.due) return null
  const waits = of.turnStartedMs !== null && of.aliveMs > of.turnStartedMs
  const silent = waits && of.nowMs - of.aliveMs > SILENT_AFTER_MS
  if (!silent) return { at: Math.min(of.due, of.nowMs + WATCH_EVERY_MS), silentSince: null }
  if (of.silentSince === of.aliveMs) return null
  return { at: Math.min(of.due, of.nowMs + SECOND_LOOK_MS), silentSince: of.aliveMs }
}

/** The worker's agent run jobs: one execution's turn, and the watchdog of a lost turn. */
export function registerTestAgentJobs(registry: JobRegistry): void {
  if (!registry.has(EXECUTION_JOB)) {
    registry.register(EXECUTION_JOB, { samplePayload: { agentRunId: '01a2273d-97a2-7000-9e62-918f72541cb5', position: 0 }, maxAttempts: EXECUTION_MAX_ATTEMPTS, handler: runExecution })
  }
  if (!registry.has(WATCHDOG_JOB)) {
    registry.register(WATCHDOG_JOB, { samplePayload: { agentRunId: '01a2273d-97a2-7000-9e62-918f72541cb5', position: 0, deadline: 1_764_000_000_000 }, maxAttempts: 3, handler: watchdog })
  }
}

/** The agent run environment from platform-api's dependencies (main.ts). */
export function testAgentEnvOf(deps: {
  db: Db
  config: { specsTestAgent: SpecsTestAgentConfig; specsAgent: { mcpUrl: string; orgDailyCostUsd: number } }
  now: () => number
  logger: Logger
  flags: { isEnabled(key: 'specs.tests_agent' | 'specs.tests' | 'specs.open_repository' | 'specs.lost_programs', ctx: { orgId: string; userId?: string }): boolean }
  runnerCalls: RunnerCallDeps
  runners: Pick<RunnerServices, 'createAgentWorkspace' | 'renewAgentNetwork' | 'setAgentWorkspaceRepositories' | 'line'>
  objects: Pick<ObjectsService, 'putFromServer' | 'delete' | 'read'>
  tests: () => TestsEnv
  keys?: Pick<KeyServices, 'decryptForOrg'>
  /** BRN-4: the GitHub App, to ask which repositories a person can open (null: nothing private is read with the setting on). */
  git?: PersonAccessDeps['git']
}): TestAgentEnv {
  return {
    db: deps.db,
    config: deps.config.specsTestAgent,
    orgDailyCostUsd: deps.config.specsAgent.orgDailyCostUsd,
    now: deps.now,
    logger: deps.logger,
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
    runnerCalls: deps.runnerCalls,
    runners: deps.runners,
    personScope: personScopeCheck({ db: deps.db, git: deps.git ?? null }),
    objects: deps.objects,
    tests: deps.tests,
    mcpUrl: deps.config.specsAgent.mcpUrl,
    ...(deps.keys ? { keys: deps.keys } : {}),
  }
}
