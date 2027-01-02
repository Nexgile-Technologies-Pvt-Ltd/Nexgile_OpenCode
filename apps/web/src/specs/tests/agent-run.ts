/**
 * **Run with agent** on a test run's page (TST-4.3): the model of the dialog, the button and the progress in the run's
 * header. Pure, so its rules are unit-tested; `RunWithAgent.tsx` draws them.
 *
 * - **The button** shows for people who may write tests while `specs.tests_agent` is on, and is turned off with its
 *   reason when the run is not In progress, or the agent is already running cases in the project (the answer's
 *   `mayStart`). The platform checks every rule again (TST-4.2).
 * - **The dialog** takes the executions (every Untested one the person may record, ticked), the test environment's
 *   address, the environment of the project's `.nexgile/browser.json` whose test accounts the agent may use, and setup
 *   notes (at most 4,000 characters). The fields are checked as the API checks them before anything is sent. RUL-8: the
 *   person confirms that the address is a test system, and an environment the project marks as production is refused.
 * - **The progress** says what the agent does now, how far it is and what it cost, and why it stopped; it is read
 *   again every few seconds while the agent runs.
 */
import { productionEnvironment, TEST_AGENT_BROWSER_ENVIRONMENT_PATTERN, TEST_AGENT_LIMITS, type StartTestAgentRunBody, type TestAgentRun, type TestAgentRunAnswer, type TestEnvironment, type TestRunAnswer } from '@nexgile/platform-client'
import { formatDollars, formatNumber } from '../../format'
import { codeOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { testsProblem, type TestsProblem } from './errors'
import type { CaseFault } from './model'
import type { TestsRights } from './model'

/** How often the run's agent run is read again while it is queued or running. */
export const AGENT_RUN_POLL_MS = 3_000
/** How long it is read on after it ended: a stopped case answers within 15 s (platform-api's `CANCEL_WAIT_MS`), with what it cost. */
export const AGENT_RUN_SETTLE_MS = 20_000

export interface AgentRunValues {
  /** The ticked executions, in the run's order. */
  executionIds: readonly string[]
  environmentUrl: string
  browserEnvironment: string
  notes: string
  /** RUL-8: the person says that the address is a test system. */
  testSystem: boolean
}

/** RUL-8, null while `specs.rule_tests` is off: the environments of the project's file, empty while it was not read. */
export type AgentRunGuard = { environments: readonly TestEnvironment[] } | null

/** The production environment that the dialog's address or environment is, if any. */
export const productionOf = (v: Pick<AgentRunValues, 'environmentUrl' | 'browserEnvironment'>, guard: AgentRunGuard): TestEnvironment | null =>
  guard ? productionEnvironment(guard.environments, v.environmentUrl, v.browserEnvironment.trim() || null) : null

/** Why an environment of the file is listed and cannot be chosen: production is never tested, and no agent in the cloud reaches a developer's computer. */
export const closedEnvironmentKey = (e: Pick<TestEnvironment, 'kind'>): string | null =>
  e.kind === 'production' ? 'specs.tests.agent.productionEnvironment' : e.kind === 'local' ? 'specs.tests.agent.localEnvironment' : null

/** Characters as the platform counts them (code points). */
export const codePoints = (text: string): number => [...text].length

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/

/** The address's problem, as the platform words its rules (http or https, no user name or password, at most 2,048 characters). */
function urlFault(value: string): CaseFault | null {
  const text = value.trim()
  if (!text) return { field: 'environmentUrl', key: 'specs.tests.agent.errors.urlRequired' }
  if (text.length > TEST_AGENT_LIMITS.environmentUrlChars) return { field: 'environmentUrl', key: 'specs.tests.agent.errors.urlTooLong', values: { max: TEST_AGENT_LIMITS.environmentUrlChars } }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { field: 'environmentUrl', key: 'specs.tests.agent.errors.url' }
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname) return { field: 'environmentUrl', key: 'specs.tests.agent.errors.url' }
  if (url.username || url.password) return { field: 'environmentUrl', key: 'specs.tests.agent.errors.userinfo' }
  return null
}

/** The fields' problems before anything is sent. */
export function checkAgentRun(v: AgentRunValues, guard: AgentRunGuard = null): CaseFault[] {
  const faults: CaseFault[] = []
  if (v.executionIds.length === 0) faults.push({ field: 'executionIds', key: 'specs.tests.agent.errors.noExecutions' })
  else if (v.executionIds.length > TEST_AGENT_LIMITS.executionsPerRun) faults.push({ field: 'executionIds', key: 'specs.tests.agent.errors.tooManyExecutions', values: { max: TEST_AGENT_LIMITS.executionsPerRun } })
  const url = urlFault(v.environmentUrl)
  const production = productionOf(v, guard)
  if (url) faults.push(url)
  else if (production) faults.push({ field: 'environmentUrl', key: 'specs.tests.agent.errors.production', values: { name: production.name } })
  const env = v.browserEnvironment.trim()
  if (env && !TEST_AGENT_BROWSER_ENVIRONMENT_PATTERN.test(env)) faults.push({ field: 'browserEnvironment', key: 'specs.tests.agent.errors.environmentName' })
  if (codePoints(v.notes.trim()) > TEST_AGENT_LIMITS.notesChars) faults.push({ field: 'notes', key: 'specs.tests.agent.errors.notesTooLong', values: { max: TEST_AGENT_LIMITS.notesChars } })
  else if (CONTROL.test(v.notes)) faults.push({ field: 'notes', key: 'specs.tests.agent.errors.notesControl' })
  if (guard && !v.testSystem) faults.push({ field: 'testSystem', key: 'specs.tests.agent.errors.notConfirmed' })
  return faults
}

/** The start route's body of the dialog's values (an empty field is left out). */
export function startAgentRunBody(v: AgentRunValues): StartTestAgentRunBody {
  const env = v.browserEnvironment.trim()
  const notes = v.notes.trim()
  return {
    executionIds: [...v.executionIds],
    environmentUrl: v.environmentUrl.trim(),
    ...(env ? { browserEnvironment: env } : {}),
    ...(notes ? { notes } : {}),
    ...(v.testSystem ? { testSystem: true } : {}),
  }
}

/** The sentence of each rule of 422 `invalid_agent_run` (`details.field` and `details.rule`). */
const RULE_KEYS: Readonly<Record<string, string>> = {
  'environmentUrl:url': 'specs.tests.agent.errors.url',
  'environmentUrl:userinfo': 'specs.tests.agent.errors.userinfo',
  'environmentUrl:max_chars': 'specs.tests.agent.errors.urlTooLong',
  'environmentUrl:port': 'specs.tests.agent.errors.port',
  'environmentUrl:private_address': 'specs.tests.agent.errors.privateAddress',
  'browserEnvironment:name': 'specs.tests.agent.errors.environmentName',
  'notes:max_chars': 'specs.tests.agent.errors.notesTooLong',
  'notes:control_characters': 'specs.tests.agent.errors.notesControl',
  'executionIds:not_in_run': 'specs.tests.agent.errors.notInRun',
  'executionIds:none_untested': 'specs.tests.agent.errors.noneUntested',
  'executionIds:not_untested': 'specs.tests.agent.errors.notUntested',
  'executionIds:not_yours': 'specs.tests.agent.errors.notYours',
  'executionIds:max_items': 'specs.tests.agent.errors.tooManyExecutions',
  'testSystem:not_confirmed': 'specs.tests.agent.errors.notConfirmed',
  'run:no_name': 'specs.tests.agent.errors.noName',
}

/** A refused start or stop, in words, with what the dialog links to. */
export interface AgentRunProblem extends TestsProblem {
  /** 422 `host_not_allowed`: the organisation's Network access page (`/o/<slug>/settings/network`) and the host. */
  network?: { path: string; host: string }
  /** 409 `agent_not_ready`: the organisation's AI settings, where the connection is set up (ACC-2). */
  setupAi?: boolean
}

function details(error: unknown): Record<string, unknown> {
  const d = (error as { details?: unknown } | null)?.details
  return d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : {}
}

/** The words of a failed start or stop. */
export function agentRunProblem(error: unknown): AgentRunProblem {
  const code = codeOf(error)
  const d = details(error)
  if (code === 'invalid_agent_run') {
    const field = typeof d.field === 'string' ? d.field : ''
    const key = RULE_KEYS[`${field}:${String(d.rule)}`] ?? 'specs.tests.agent.errors.invalid'
    const values = typeof d.max === 'number' ? { max: d.max } : undefined
    return { key, ...(values ? { values } : {}), faults: [{ field: field || 'form', key, ...(values ? { values } : {}) }] }
  }
  if (code === 'host_not_allowed') {
    const host = typeof d.host === 'string' ? d.host : ''
    const path = typeof d.settingsPath === 'string' && d.settingsPath.startsWith('/o/') ? d.settingsPath : ''
    return { key: 'specs.tests.agent.errors.hostNotAllowedNamed', values: { host }, ...(path ? { network: { path, host } } : {}), faults: [{ field: 'environmentUrl', key: 'specs.tests.agent.errors.hostNotAllowedNamed', values: { host } }] }
  }
  if (code === 'agent_not_ready') return { ...agentProblem(error), setupAi: true }
  // the day's limit of the organisation's agents, and who can raise it
  if (code === 'quota_exceeded') return agentProblem(error)
  if (code === 'agent_run_active') return { key: 'specs.tests.agent.errors.agentRunActive' }
  if (code === 'feature_disabled' && d.flag === 'specs.tests_agent') return { key: 'specs.tests.agent.errors.disabled' }
  return testsProblem(error)
}

/** A run that is queued or running: the page reads it again until it ends. */
export const agentRunLive = (a: TestAgentRun | null | undefined): boolean => a?.status === 'queued' || a?.status === 'running'

/**
 * What the page still says of the last thing done: "The agent will run 3 cases" is about to happen only while that run
 * is live. Once it ended or was stopped, the panel says how it ended, and the promise would contradict it.
 */
export const flashThatStands = <F extends { kind: string }>(flash: F | null, live: boolean): F | null =>
  flash?.kind === 'agentStarted' && !live ? null : flash

export interface AgentButtonState {
  /** Shown at all: a person who may write tests, the kill switch on. */
  show: boolean
  /** Why it is turned off (an i18n key), or null when it may be pressed. */
  disabledKey: string | null
}

/** The run's agent run as the page has it: read, being read for the first time, or its read failed. */
export type AgentRead = TestAgentRunAnswer | 'loading' | 'failed'

/**
 * The **Run with agent** button of a run's header: hidden without the right to write tests or with the kill switch
 * off; turned off, with its reason, when the run is not In progress, has no name, or the agent runs cases of this run
 * or of another run of the project.
 */
export function agentButtonState(run: Pick<TestRunAnswer['run'], 'status' | 'name'>, agent: AgentRead, rights: Pick<TestsRights, 'write'>, flagOn: boolean): AgentButtonState {
  if (!flagOn || !rights.write) return { show: false, disabledKey: null }
  if (run.status !== 'in_progress') return { show: true, disabledKey: run.status === 'draft' ? 'specs.tests.agent.disabledDraft' : 'specs.tests.agent.disabledCompleted' }
  if (!run.name.trim()) return { show: true, disabledKey: 'specs.tests.agent.disabledNoName' }
  if (agent === 'loading') return { show: true, disabledKey: 'specs.tests.agent.disabledLoading' }
  if (agent === 'failed') return { show: true, disabledKey: 'specs.tests.agent.disabledFailed' }
  if (agentRunLive(agent.agentRun)) return { show: true, disabledKey: 'specs.tests.agent.disabledRunning' }
  if (!agent.mayStart) return { show: true, disabledKey: 'specs.tests.agent.disabledBusy' }
  return { show: true, disabledKey: null }
}

/** Why a stopped or failed agent run ended, in words. */
const END_KEYS: Readonly<Record<string, string>> = {
  feature_disabled: 'specs.tests.agent.end.featureDisabled',
  project_read_only: 'specs.tests.agent.end.projectReadOnly',
  run_not_in_progress: 'specs.tests.agent.end.runEnded',
  run_cost_limit: 'specs.tests.agent.end.costLimit',
  agent_not_ready: 'specs.tests.agent.end.notReady',
  not_allowed: 'specs.tests.agent.end.notAllowed',
  runner_unavailable: 'specs.tests.agent.end.runnerUnavailable',
  running_limit: 'specs.tests.agent.end.runningLimit',
  runner_time_limit: 'specs.tests.agent.end.runnerTimeLimit',
  plan_limit: 'specs.tests.agent.end.planLimit',
  budget_ended: 'specs.tests.agent.end.budgetEnded',
  lost: 'specs.tests.agent.end.lost',
  production_environment: 'specs.tests.agent.end.production',
  turn_failed: 'specs.tests.agent.end.turnFailed',
}

export interface Sentence {
  key: string
  values: Record<string, string | number>
}

/** Money as the header shows it. */
export const usd = (n: number): string => formatDollars(n)

/**
 * The progress line of the run's header: what the agent does now and how far it is, or how it ended. `keyOf` names an
 * execution by its case's key (`TC-2`) when the page knows it; `name` is the person who stopped it.
 */
export function agentRunSentence(a: TestAgentRun, keyOf: (executionId: string) => string | null, formerName: string): Sentence {
  const total = a.executionIds.length
  const done = Math.min(a.done, total)
  if (a.status === 'queued') return { key: 'specs.tests.agent.status.queued', values: { count: total } }
  if (a.status === 'running') {
    if (!a.currentExecutionId) return { key: 'specs.tests.agent.status.between', values: { done, total } }
    const key = keyOf(a.currentExecutionId)
    const n = Math.min(done + 1, total)
    return key ? { key: 'specs.tests.agent.status.running', values: { key, n: formatNumber(n), total } } : { key: 'specs.tests.agent.status.runningCase', values: { n: formatNumber(n), total } }
  }
  if (a.status === 'finished') return { key: 'specs.tests.agent.status.finished', values: { count: total } }
  if (a.errorCode === 'stopped' || a.errorCode === null) {
    return a.stoppedBy
      ? { key: 'specs.tests.agent.status.stoppedBy', values: { name: a.stoppedBy.name ?? formerName, done, total } }
      : { key: 'specs.tests.agent.status.stopped', values: { done, total } }
  }
  // it had not spent its own amount: what the organisation's agents may cost in a day was reached
  if (a.errorCode === 'run_cost_limit' && a.costUsd < a.maxCostUsd) return { key: 'specs.tests.agent.end.dayLimit', values: { done, total } }
  return { key: END_KEYS[a.errorCode] ?? 'specs.tests.agent.end.turnFailed', values: { done, total, max: usd(a.maxCostUsd) } }
}
