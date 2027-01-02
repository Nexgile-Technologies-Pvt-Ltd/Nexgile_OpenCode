/**
 * TST-4.3: **Run with agent** on a run's page. The model (`agent-run.ts`: the dialog's checks and body, the refusals in
 * words, the button's state, the progress sentence) and its views rendered with `react-dom/server` and the real English
 * strings: the button (hidden, or turned off with its reason), the agent's progress with **Stop**, the **Agent** mark in
 * the table and the panel, and the evidence that plays a recording.
 */
import { describe, expect, test } from 'bun:test'
import { TEST_AGENT_LIMITS, type AttachmentSummary, type TestAgentRun, type TestAgentRunAnswer, type TestExecution, type TestExecutionSummary, type TestRun, type TestRunAnswer, type TestsAction } from '@nexgile/platform-client'
import { en, i18n, render, textOf } from '../../__tests__/fixtures'
import { ItemAttachmentsView, previewKind } from '../../items/ItemAttachments'
import { agentButtonState, agentRunLive, agentRunProblem, agentRunSentence, checkAgentRun, codePoints, flashThatStands, startAgentRunBody, usd, type AgentButtonState, type AgentRunValues } from '../agent-run'
import { ExecutionView } from '../ExecutionPanel'
import { NO_EXECUTION_FILTERS } from '../runs-model'
import { testsRights } from '../model'
import { MostCost } from '../../agent/without-price'
import { AgentRunPanel } from '../RunWithAgent'
import { runInBar, TestRunView, type TestRunViewProps } from '../TestRunPage'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = Date.parse('2026-12-19T12:00:00.000Z')
const noop = () => {}
const EDITOR: TestsAction[] = ['tests.read', 'tests.comment', 'tests.write']
const VIEWER: TestsAction[] = ['tests.read']
const EDDIE = { id: ID(7), name: 'Eddie Editor' }
const OLIVIA = { id: ID(8), name: 'Olivia Owner' }
const counts = { untested: 2, pass: 1, fail: 0, blocked: 0, skipped: 0, invalid: 0, total: 3 }
const values = (extra: Partial<AgentRunValues> = {}): AgentRunValues => ({ executionIds: [ID(101)], environmentUrl: 'https://staging.example.com', browserEnvironment: '', notes: '', testSystem: false, ...extra })
const apiError = (code: string, details: Record<string, unknown> = {}, status = 422) => ({ code, status, details, message: 'refused' })

function run(extra: Partial<TestRun> = {}): TestRun {
  return {
    id: ID(1),
    projectId: ID(900),
    name: 'Release 2.4 smoke',
    environment: 'staging',
    system: null,
    systemName: null,
    variant: [],
    status: 'in_progress',
    owner: EDDIE,
    counts,
    version: 3,
    createdBy: EDDIE,
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T11:00:00.000Z',
    startedAt: '2026-12-19T10:05:00.000Z',
    completedAt: null,
    completedBy: null,
    ...extra,
  }
}

function summary(n: number, extra: Partial<TestExecutionSummary> = {}): TestExecutionSummary {
  return {
    id: ID(100 + n),
    runId: ID(1),
    caseId: ID(200 + n),
    caseKey: `TC-${n}`,
    caseTitle: `Case ${n}`,
    caseChanged: false,
    caseDeleted: false,
    tester: EDDIE,
    result: 'untested',
    hasComment: false,
    recordedSource: null,
    startedAt: null,
    finishedAt: null,
    version: 1,
    ...extra,
  }
}

function agentRun(extra: Partial<TestAgentRun> = {}): TestAgentRun {
  return {
    id: ID(500),
    runId: ID(1),
    projectId: ID(900),
    status: 'running',
    startedBy: OLIVIA,
    environmentUrl: 'https://staging.example.com',
    browserEnvironment: null,
    executionIds: [ID(101), ID(102), ID(103)],
    done: 1,
    currentExecutionId: ID(102),
    costUsd: 0.4567,
    maxCostUsd: 20,
    errorCode: null,
    stoppedBy: null,
    createdAt: '2026-12-19T11:50:00.000Z',
    startedAt: '2026-12-19T11:50:05.000Z',
    finishedAt: null,
    ...extra,
  }
}

const answerOf = (a: TestAgentRun | null, extra: Partial<TestAgentRunAnswer> = {}): TestAgentRunAnswer => ({ agentRun: a, mayStart: false, mayStop: true, ...extra })

function runPage(extra: Partial<TestRunViewProps> = {}, answer: Partial<TestRunAnswer> = {}): string {
  const a: TestRunAnswer = { run: run(), allowed: EDITOR, mayManage: true, ...answer }
  return render(
    <TestRunView
      onAssignedRead={noop}
      answer={a}
      people={[{ userId: ID(7), displayName: 'Eddie Editor' }]}
      filters={NO_EXECUTION_FILTERS}
      list={{ status: 'ready', items: [summary(1, { result: 'pass', recordedSource: 'agent', finishedAt: '2026-12-19T11:55:00.000Z' }), summary(2, { result: 'fail', recordedSource: 'person' }), summary(3, { recordedSource: 'agent' })], next: null, total: 3, groups: [], mayManage: true, problem: null, more: false }}
      selected={new Set()}
      collapsed={new Set()}
      now={now}
      onFilters={noop}
      onOpen={noop}
      onMore={noop}
      onRetry={noop}
      onToggle={noop}
      onToggleAll={noop}
      onFold={noop}
      onAssign={noop}
      {...extra}
    />,
  )
}

function panel(a: TestAgentRunAnswer, extra: Partial<Parameters<typeof AgentRunPanel>[0]> = {}): string {
  return render(<AgentRunPanel answer={a} orgSlug="acme-dev" keyOf={(id) => (id === ID(102) ? 'TC-2' : null)} stopping={false} problem={null} onStop={noop} {...extra} />)
}

describe("the dialog's checks", () => {
  test('a valid start has no fault; the body trims and leaves empty fields out', () => {
    expect(checkAgentRun(values())).toEqual([])
    expect(startAgentRunBody(values({ environmentUrl: '  https://staging.example.com/shop  ', browserEnvironment: ' ', notes: '\n ' }))).toEqual({ executionIds: [ID(101)], environmentUrl: 'https://staging.example.com/shop' })
    expect(startAgentRunBody(values({ browserEnvironment: ' staging ', notes: ' Use the Blue mug. ' }))).toEqual({ executionIds: [ID(101)], environmentUrl: 'https://staging.example.com', browserEnvironment: 'staging', notes: 'Use the Blue mug.' })
  })

  test('the executions: at least one, at most the limit', () => {
    expect(checkAgentRun(values({ executionIds: [] })).map((f) => f.key)).toEqual(['specs.tests.agent.errors.noExecutions'])
    const many = Array.from({ length: TEST_AGENT_LIMITS.executionsPerRun + 1 }, (_, i) => ID(1000 + i))
    expect(checkAgentRun(values({ executionIds: many }))).toEqual([{ field: 'executionIds', key: 'specs.tests.agent.errors.tooManyExecutions', values: { max: TEST_AGENT_LIMITS.executionsPerRun } }])
  })

  test('the address: required, http or https, no user name or password, at most 2,048 characters', () => {
    const keyOf = (url: string) => checkAgentRun(values({ environmentUrl: url })).map((f) => f.key)
    expect(keyOf('')).toEqual(['specs.tests.agent.errors.urlRequired'])
    expect(keyOf('   ')).toEqual(['specs.tests.agent.errors.urlRequired'])
    for (const bad of ['staging.example.com', 'ftp://staging.example.com', 'javascript:alert(1)', 'file:///etc/passwd', 'http://', 'data:text/html,x']) expect(keyOf(bad)).toEqual(['specs.tests.agent.errors.url'])
    expect(keyOf('https://olivia:hunter2@staging.example.com')).toEqual(['specs.tests.agent.errors.userinfo'])
    expect(keyOf('https://olivia@staging.example.com')).toEqual(['specs.tests.agent.errors.userinfo'])
    expect(keyOf(`https://staging.example.com/${'a'.repeat(TEST_AGENT_LIMITS.environmentUrlChars)}`)).toEqual(['specs.tests.agent.errors.urlTooLong'])
    // a port is the platform's to judge (only 80 and 443 outside development)
    expect(keyOf('http://localhost:8080/')).toEqual([])
    expect(keyOf('HTTPS://Staging.Example.com')).toEqual([])
  })

  test("the test accounts' environment: a name of .nexgile/browser.json", () => {
    expect(checkAgentRun(values({ browserEnvironment: 'staging_2-eu' }))).toEqual([])
    for (const bad of ['2staging', 'stag ing', 'staging/prod', `s${'x'.repeat(32)}`, '../x']) {
      expect(checkAgentRun(values({ browserEnvironment: bad })).map((f) => f.key)).toEqual(['specs.tests.agent.errors.environmentName'])
    }
  })

  test('the notes: at most 4,000 characters as the platform counts them, no control characters', () => {
    expect(codePoints('😀é')).toBe(2)
    expect(checkAgentRun(values({ notes: '😀'.repeat(TEST_AGENT_LIMITS.notesChars) }))).toEqual([])
    expect(checkAgentRun(values({ notes: 'x'.repeat(TEST_AGENT_LIMITS.notesChars + 1) })).map((f) => f.key)).toEqual(['specs.tests.agent.errors.notesTooLong'])
    expect(checkAgentRun(values({ notes: 'line one\nline two\ttabbed' }))).toEqual([])
    expect(checkAgentRun(values({ notes: 'bell \u0007' })).map((f) => f.key)).toEqual(['specs.tests.agent.errors.notesControl'])
  })

  test('every fault is reported at once', () => {
    expect(checkAgentRun({ executionIds: [], environmentUrl: 'nope', browserEnvironment: '1', notes: '\u0000', testSystem: true }).map((f) => f.field)).toEqual(['executionIds', 'environmentUrl', 'browserEnvironment', 'notes'])
  })
})

describe('a refused start or stop in words', () => {
  test('each rule of invalid_agent_run names its field', () => {
    const cases: Array<[string, string, string]> = [
      ['environmentUrl', 'port', 'specs.tests.agent.errors.port'],
      ['environmentUrl', 'userinfo', 'specs.tests.agent.errors.userinfo'],
      ['executionIds', 'not_untested', 'specs.tests.agent.errors.notUntested'],
      ['executionIds', 'not_yours', 'specs.tests.agent.errors.notYours'],
      ['executionIds', 'none_untested', 'specs.tests.agent.errors.noneUntested'],
      ['executionIds', 'not_in_run', 'specs.tests.agent.errors.notInRun'],
      ['run', 'no_name', 'specs.tests.agent.errors.noName'],
      ['notes', 'control_characters', 'specs.tests.agent.errors.notesControl'],
    ]
    for (const [field, rule, key] of cases) {
      const p = agentRunProblem(apiError('invalid_agent_run', { field, rule }))
      expect(p.key).toBe(key)
      expect(p.faults).toEqual([{ field, key }])
    }
    expect(agentRunProblem(apiError('invalid_agent_run', { field: 'notes', rule: 'max_chars', max: 4000 })).faults).toEqual([{ field: 'notes', key: 'specs.tests.agent.errors.notesTooLong', values: { max: 4000 } }])
    // a rule this page does not know yet still says something true
    expect(agentRunProblem(apiError('invalid_agent_run', { field: 'later', rule: 'new_rule' })).key).toBe('specs.tests.agent.errors.invalid')
    expect(agentRunProblem(apiError('invalid_agent_run')).faults).toEqual([{ field: 'form', key: 'specs.tests.agent.errors.invalid' }])
  })

  test('a host off the allow-list names it and links to Network access, never to another site', () => {
    const p = agentRunProblem(apiError('host_not_allowed', { host: 'shop.example.com', settingsPath: '/o/acme-dev/settings/network' }))
    expect(p.network).toEqual({ path: '/o/acme-dev/settings/network', host: 'shop.example.com' })
    expect(en(p.key, p.values)).toContain('shop.example.com')
    expect(p.faults?.[0]?.field).toBe('environmentUrl')
    expect(agentRunProblem(apiError('host_not_allowed', { host: 'x.test', settingsPath: 'https://evil.example/o/' })).network).toBeUndefined()
    expect(agentRunProblem(apiError('host_not_allowed', { host: 'x.test', settingsPath: '//evil.example' })).network).toBeUndefined()
  })

  test('no usable AI connection links to the AI settings; one agent run at a time; the kill switch', () => {
    const notReady = agentRunProblem(apiError('agent_not_ready', { reason: 'no_connection' }, 409))
    expect(notReady.setupAi).toBe(true)
    expect(notReady.key.startsWith('specs.agent.')).toBe(true)
    expect(agentRunProblem(apiError('agent_run_active', {}, 409)).key).toBe('specs.tests.agent.errors.agentRunActive')
    expect(agentRunProblem(apiError('feature_disabled', { flag: 'specs.tests_agent' }, 403)).key).toBe('specs.tests.agent.errors.disabled')
    // the run left In progress meanwhile: the tests' own sentence
    expect(agentRunProblem(apiError('run_not_in_progress', {}, 409)).key).toBe('specs.tests.errors.runNotInProgress')
  })
})

describe('the button', () => {
  const ready = answerOf(null, { mayStart: true, mayStop: false })
  const write = { write: true }
  test('hidden with the kill switch off or without the right to write tests', () => {
    expect(agentButtonState(run(), ready, write, false).show).toBe(false)
    expect(agentButtonState(run(), ready, { write: false }, true).show).toBe(false)
  })

  test('turned off with its reason', () => {
    expect(agentButtonState(run({ status: 'draft' }), ready, write, true).disabledKey).toBe('specs.tests.agent.disabledDraft')
    expect(agentButtonState(run({ status: 'completed' }), ready, write, true).disabledKey).toBe('specs.tests.agent.disabledCompleted')
    expect(agentButtonState(run({ name: '   ' }), ready, write, true).disabledKey).toBe('specs.tests.agent.disabledNoName')
    expect(agentButtonState(run(), 'loading', write, true).disabledKey).toBe('specs.tests.agent.disabledLoading')
    expect(agentButtonState(run(), 'failed', write, true).disabledKey).toBe('specs.tests.agent.disabledFailed')
    expect(agentButtonState(run(), answerOf(agentRun({ status: 'queued' })), write, true).disabledKey).toBe('specs.tests.agent.disabledRunning')
    expect(agentButtonState(run(), answerOf(agentRun()), write, true).disabledKey).toBe('specs.tests.agent.disabledRunning')
    // another run of the project has the agent
    expect(agentButtonState(run(), answerOf(null, { mayStart: false }), write, true).disabledKey).toBe('specs.tests.agent.disabledBusy')
    for (const key of ['disabledDraft', 'disabledCompleted', 'disabledNoName', 'disabledLoading', 'disabledFailed', 'disabledRunning', 'disabledBusy']) expect(en(`specs.tests.agent.${key}`)).not.toContain('specs.')
  })

  test('on once the run is In progress, named and the agent free; after an ended agent run too', () => {
    expect(agentButtonState(run(), ready, write, true)).toEqual({ show: true, disabledKey: null })
    expect(agentButtonState(run(), answerOf(agentRun({ status: 'finished', done: 3, currentExecutionId: null }), { mayStart: true }), write, true)).toEqual({ show: true, disabledKey: null })
  })

  test("in the bar of the run's page: shown on, or off with its reason; hidden for a viewer", () => {
    const inBar = (agentButton: AgentButtonState) =>
      runInBar(i18n.t, { run: run(), actions: [], agentButton, mayChange: false, scriptOn: false, busy: null, path: '/runs/1', backPath: '/runs', onAction: noop, onAgent: noop, onScript: noop, onBug: noop }).entries!.find((entry) => entry && entry.id === 'agent')
    const on = inBar({ show: true, disabledKey: null })
    expect(on).toMatchObject({ label: en('specs.tests.agent.open'), data: { 'data-run-agent': 'on', 'data-run-agent-why': '' } })
    expect(on).not.toHaveProperty('notNow')
    // the bar's menu says the reason with the entry, which stays in reach of the keyboard
    expect(inBar({ show: true, disabledKey: 'specs.tests.agent.disabledDraft' })).toMatchObject({ notNow: en('specs.tests.agent.disabledDraft'), data: { 'data-run-agent': 'off', 'data-run-agent-why': 'specs.tests.agent.disabledDraft' } })
    expect(inBar(agentButtonState(run(), ready, testsRights(VIEWER), true))).toBeUndefined()
  })
})

describe("the agent's progress", () => {
  const former = 'A former member'
  const keyOf = (id: string) => (id === ID(102) ? 'TC-2' : null)
  test('queued, running a case, between cases, finished', () => {
    expect(agentRunSentence(agentRun({ status: 'queued', done: 0, currentExecutionId: null }), keyOf, former)).toEqual({ key: 'specs.tests.agent.status.queued', values: { count: 3 } })
    expect(agentRunSentence(agentRun(), keyOf, former)).toEqual({ key: 'specs.tests.agent.status.running', values: { key: 'TC-2', n: '2', total: 3 } })
    // the case is not on the page (another filter or page): its number only
    expect(agentRunSentence(agentRun({ currentExecutionId: ID(103), done: 2 }), keyOf, former)).toEqual({ key: 'specs.tests.agent.status.runningCase', values: { n: '3', total: 3 } })
    expect(agentRunSentence(agentRun({ currentExecutionId: null }), keyOf, former)).toEqual({ key: 'specs.tests.agent.status.between', values: { done: 1, total: 3 } })
    expect(agentRunSentence(agentRun({ status: 'finished', done: 3, currentExecutionId: null }), keyOf, former)).toEqual({ key: 'specs.tests.agent.status.finished', values: { count: 3 } })
    expect(en('specs.tests.agent.status.finished', { count: 1 })).toBe('The agent ran 1 case.')
  })

  test('stopped by someone, or for a reason; done never above the total', () => {
    expect(agentRunSentence(agentRun({ status: 'stopped', errorCode: 'stopped', stoppedBy: EDDIE, currentExecutionId: null }), keyOf, former)).toEqual({ key: 'specs.tests.agent.status.stoppedBy', values: { name: 'Eddie Editor', done: 1, total: 3 } })
    expect(agentRunSentence(agentRun({ status: 'stopped', errorCode: 'stopped', stoppedBy: { id: ID(9), name: null } }), keyOf, former).values.name).toBe(former)
    expect(agentRunSentence(agentRun({ status: 'stopped', errorCode: 'stopped', stoppedBy: null }), keyOf, former).key).toBe('specs.tests.agent.status.stopped')
    const ends: Array<[TestAgentRun['errorCode'], string]> = [
      ['feature_disabled', 'featureDisabled'],
      ['project_read_only', 'projectReadOnly'],
      ['run_not_in_progress', 'runEnded'],
      ['run_cost_limit', 'costLimit'],
      ['agent_not_ready', 'notReady'],
      ['not_allowed', 'notAllowed'],
      ['runner_unavailable', 'runnerUnavailable'],
      ['running_limit', 'runningLimit'],
      ['runner_time_limit', 'runnerTimeLimit'],
      ['plan_limit', 'planLimit'],
      ['lost', 'lost'],
      ['turn_failed', 'turnFailed'],
    ]
    for (const [code, key] of ends) {
      const s = agentRunSentence(agentRun({ status: code === 'run_cost_limit' || code === 'feature_disabled' ? 'stopped' : 'failed', errorCode: code, done: 5, ...(code === 'run_cost_limit' ? { costUsd: 20, maxCostUsd: 20 } : {}) }), keyOf, former)
      expect(s.key).toBe(`specs.tests.agent.end.${key}`)
      expect(s.values.done).toBe(3)
      expect(en(s.key, s.values)).toContain('3 of 3')
    }
    expect(en('specs.tests.agent.end.costLimit', { done: 1, total: 3, max: usd(20) })).toContain('$20.00')
  })

  test("a run that stopped below its own amount met what the organisation's agents may cost in a day, and says who can change that", () => {
    const s = agentRunSentence(agentRun({ status: 'stopped', errorCode: 'run_cost_limit', done: 2, costUsd: 1.4, maxCostUsd: 20, currentExecutionId: null }), keyOf, former)
    expect(s).toEqual({ key: 'specs.tests.agent.end.dayLimit', values: { done: 2, total: 3 } })
    expect(en(s.key, s.values)).toBe("The agent stopped after 2 of 3 cases: your organisation's agents reached today's cost limit. An owner or admin can raise it in Settings, under AI.")
    // a turn may pass the amount by a little
    expect(agentRunSentence(agentRun({ status: 'stopped', errorCode: 'run_cost_limit', costUsd: 20.03, maxCostUsd: 20 }), keyOf, former).key).toBe('specs.tests.agent.end.costLimit')
  })

  test("a start that the day has no room for says so in the words of the agent's other work", () => {
    const refused = (details: Record<string, unknown>) => en(agentRunProblem(apiError('quota_exceeded', { limitKey: 'specs.agent.daily_cost', limit: 25, ...details }, 402)).key)
    expect(refused({ raisable: true })).toContain("agents reached today's cost limit. An Owner or Admin can raise it")
    expect(refused({ raisable: true, held: true })).toContain('Try again in a few minutes')
  })

  test('what it costs at most is said before the start', () => {
    const say = (props: { usd: number; perCase?: number }) => textOf(render(<MostCost {...props} />))
    expect(say({ usd: 3, perCase: 1 })).toBe("This costs $3 at most: up to $1 for each test case. It counts in what your organisation's agents may cost in a day.")
    expect(say({ usd: 0.5 })).toBe("This costs $0.50 at most. It counts in what your organisation's agents may cost in a day.")
  })

  test('live while queued or running; money with two decimals', () => {
    expect([agentRunLive(agentRun({ status: 'queued' })), agentRunLive(agentRun()), agentRunLive(agentRun({ status: 'finished' })), agentRunLive(null)]).toEqual([true, true, false, false])
    expect([usd(0), usd(0.0042), usd(0.4567), usd(1.006), usd(20)]).toEqual(['$0.00', '$0.0042', '$0.46', '$1.01', '$20.00'])
  })

  test('"The agent will run 3 cases" goes when the run ends or is stopped, whatever else the page said stays', () => {
    const started = { kind: 'agentStarted', count: 3 }
    expect(flashThatStands(started, true)).toBe(started)
    expect(flashThatStands(started, agentRunLive(agentRun({ status: 'stopped' })))).toBeNull()
    expect(flashThatStands({ kind: 'assigned', count: 3 }, false)).toEqual({ kind: 'assigned', count: 3 })
    expect(flashThatStands(null, true)).toBeNull()
  })

  test('the panel: what runs now, the cost, who started it, and Stop for who may stop it', () => {
    const html = panel(answerOf(agentRun()))
    expect(html).toContain('data-agent-run="running"')
    expect(textOf(html)).toContain(en('specs.tests.agent.status.running', { key: 'TC-2', n: 2, total: 3 }))
    expect(textOf(html)).toContain('$0.46 of $20.00')
    expect(textOf(html)).toContain('Olivia Owner')
    expect(html).toContain('data-agent-stop=""')
    expect(html).toContain('role="status"')
    expect(panel(answerOf(agentRun(), { mayStop: false }))).not.toContain('data-agent-stop')
    expect(panel(answerOf(agentRun({ status: 'finished', done: 3, currentExecutionId: null })))).not.toContain('data-agent-stop')
    // what an ended run cost is no longer "so far"
    expect(html).toContain('Cost so far $0.46 of $20.00.')
    expect(panel(answerOf(agentRun({ status: 'stopped', errorCode: 'stopped', currentExecutionId: null })))).toContain('It cost $0.46 of $20.00.')
    const stopping = panel(answerOf(agentRun()), { stopping: true })
    expect(textOf(stopping)).toContain(en('specs.tests.agent.stopping'))
    expect(stopping).toMatch(/<button[^>]*disabled=""[^>]*data-agent-stop=""/)
    expect(panel(answerOf(null))).toBe('')
  })

  test("names are text: a starter's name with markup stays text", () => {
    const html = panel(answerOf(agentRun({ startedBy: { id: ID(9), name: '<img src=x onerror=alert(1)>' } })))
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('<img src=x onerror=alert(1)>')
  })

  test('the panel says why it stopped and a refused Stop', () => {
    const failed = panel(answerOf(agentRun({ status: 'failed', errorCode: 'runner_unavailable', currentExecutionId: null })))
    expect(failed).toContain('data-agent-run-error="runner_unavailable"')
    expect(textOf(failed)).toContain(en('specs.tests.agent.end.runnerUnavailable', { done: 1, total: 3 }))
    const refused = panel(answerOf(agentRun()), { problem: agentRunProblem(apiError('forbidden', {}, 403)) })
    expect(refused).toContain('role="alert"')
  })
})

describe('the Agent mark and the recording', () => {
  test("a result the agent recorded is marked Agent in the table; a person's, or an Untested one, is not", () => {
    const html = runPage()
    const row = (key: string) => html.slice(html.indexOf(`data-execution-row="${key}"`), html.indexOf('</tr>', html.indexOf(`data-execution-row="${key}"`)))
    expect(row('TC-1')).toContain('data-agent-mark=""')
    expect(textOf(row('TC-1'))).toContain(en('specs.tests.agent.markTitle'))
    expect(row('TC-2')).not.toContain('data-agent-mark')
    expect(row('TC-3')).not.toContain('data-agent-mark')
  })

  test('the execution panel marks it and says it was the agent, for whom', () => {
    const execution: TestExecution = {
      ...summary(1, { result: 'fail', recordedSource: 'agent', finishedAt: '2026-12-19T11:55:00.000Z', hasComment: true }),
      runName: 'Release 2.4 smoke',
      runStatus: 'in_progress',
      runSystem: null,
      runSystemName: null,
      casePreconditions: '',
      caseSteps: [{ action: 'Press Place order', expected: 'Order placed' }],
      comment: '**Expected:** Order placed\n**Actual:** nothing happened',
      recordedBy: OLIVIA,
      recordedSource: 'agent',
    }
    const html = render(
      <ExecutionView
        orgSlug="acme-dev"
        projectKey="NEX"
        answer={{ execution, allowed: EDITOR, mayRecord: true, mayAssign: false, nextUntestedId: null }}
        people={[]}
        now={now}
        busy={false}
        problem={null}
        form={null}
        evidence={null}
        onClose={noop}
        onPass={noop}
        onOpenForm={noop}
        onChangeResult={noop}
        onTester={noop}
      />,
    )
    expect(html).toContain('data-agent-mark=""')
    expect(textOf(html)).toContain('by the agent for Olivia Owner')
    const byPerson = render(
      <ExecutionView orgSlug="acme-dev" projectKey="NEX" answer={{ execution: { ...execution, recordedSource: 'person' }, allowed: EDITOR, mayRecord: true, mayAssign: false, nextUntestedId: null }} people={[]} now={now} busy={false} problem={null} form={null} evidence={null} onClose={noop} onPass={noop} onOpenForm={noop} onChangeResult={noop} onTester={noop} />,
    )
    expect(byPerson).not.toContain('data-agent-mark')
    expect(textOf(byPerson)).not.toContain('by the agent')
  })

  const file = (n: number, name: string, contentType: string, status: AttachmentSummary['status'] = 'ready'): AttachmentSummary => ({
    id: ID(700 + n),
    projectId: ID(900),
    targetType: 'test_execution',
    targetId: ID(101),
    documentId: null,
    name,
    contentType,
    sizeBytes: 2048,
    status,
    width: null,
    height: null,
    url: `/api/v1/orgs/${ID(1)}/attachments/${ID(700 + n)}`,
    createdBy: ID(8),
    createdByName: 'Olivia Owner',
    createdAt: '2026-12-19T11:55:00.000Z',
  })

  test('the evidence plays a recording and shows a GIF or screenshot in place; only ready files, only when asked', () => {
    expect(previewKind(file(1, 'recording.webm', 'video/webm'))).toBe('video')
    expect(previewKind(file(2, 'recording-2.gif', 'image/gif'))).toBe('image')
    expect(previewKind(file(3, 'final-screenshot.png', 'image/png'))).toBe('image')
    expect(previewKind(file(4, 'notes.pdf', 'application/pdf'))).toBeNull()
    expect(previewKind(file(5, 'logo.svg', 'image/svg+xml'))).toBeNull()
    expect(previewKind(file(6, 'recording.webm', 'video/webm', 'uploading'))).toBeNull()
    const items = [file(1, 'recording.webm', 'video/webm'), file(2, 'recording-2.gif', 'image/gif'), file(4, 'notes.pdf', 'application/pdf')]
    const view = (preview: boolean) =>
      render(<ItemAttachmentsView items={items} loadFailed={false} uploads={[]} canWrite={false} busy={false} problem={null} preview={preview} onPick={noop} onRetryUpload={noop} onRemoveUpload={noop} onDelete={noop} onReload={noop} />)
    const html = view(true)
    expect(html).toContain('data-item-attachment-preview="video"')
    expect(html).toContain('data-item-attachment-preview="image"')
    expect(html.match(/data-item-attachment-preview=/g)).toHaveLength(2)
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain(`aria-label="${en('specs.workItems.attachments.playOf', { name: 'recording.webm' })}"`)
    // closed until asked: no video loads with the page
    expect(html).not.toContain('<video')
    expect(view(false)).not.toContain('data-item-attachment-preview')
  })
})
