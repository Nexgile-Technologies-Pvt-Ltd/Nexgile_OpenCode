/**
 * SAG-04 step 8: the Automations pages' words and rules, read directly (`model.ts`) and through the rendered views with
 * the real English strings: a trigger and an action in words (a schedule as the desktop says it), an automation's
 * state, a run's status and reason, the banner of Pause all, the editor's draft and the body it sends (each problem
 * named under its field), the sentence of a failed call, the list, the controls (Take over only for the person asked),
 * the run history, the run detail (what started it, what it was allowed, its links) and the organisation page.
 * Nothing shown carries a header value, a secret or a webhook's path.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_ERROR_CODES, AGENT_JOB_ERRORS, DEFAULT_AUTOMATION_RESTRICTIONS, AUTOMATION_RUN_ERROR_CODES, AUTOMATION_SKIP_REASONS, AUTOMATION_TRIGGER_TYPES, triggersOf, badBodyPlaceholders, bodyTemplateIsJson, CLOUD_RUN_ERRORS, PlatformApiError, type Automation, type AutomationEffectivePermissions, type AutomationRun } from '@nexgile/platform-client'
import { STATUS_KEYS as WORK_ITEM_STATUS_KEYS } from '../../items/model'
import { en, render, textOf } from '../../__tests__/fixtures'
import { orgSettingsRegistry } from '../../../settings/pages/index'
import { AutomationForm, type AutomationFormProps } from '../AutomationForm'
import { RunHistory, TakeOverNotice } from '../AutomationPage'
import { jobDocumentHref, RunDetailView, type RunWork } from '../AutomationRunPage'
import { automationChips } from '../AutomationsHome'
import {
  actionWords,
  automationProblem,
  bodyOf,
  cloudRunIdOf,
  draftOf,
  isEmptyField,
  newTriggerDraft,
  webhookLocalName,
  fieldOfPath,
  filledForm,
  firedRecordLink,
  firedWords,
  formAfterRead,
  isTurnedOn,
  mayTakeOver,
  messagePatch,
  pauseWords,
  permissionLines,
  rightsOf,
  runDuration,
  RUNS_PAGE_SIZE,
  runsReadAgain,
  runIsGoing,
  runReasonWords,
  stateWords,
  stillWrong,
  triggerWords,
  usdWords,
  webhookHost,
  type AutomationDraft,
} from '../model'
import { OrgAutomationsView, type OrgAutomationsViewProps } from '../OrgAutomationsPage'
import { PauseBanner } from '../parts'

const ORG_SLUG = 'acme-dev'
const PROJECT = '00000000-0000-4000-8000-000000000501'
const AUTOMATION = '00000000-0000-4000-8000-00000000a001'
const RUN = '00000000-0000-4000-8000-00000000b001'
const ANN = '00000000-0000-4000-8000-0000000000b1'
const BOB = '00000000-0000-4000-8000-0000000000b2'
const REPO = '00000000-0000-4000-8000-0000000000c1'
const SPEC = '00000000-0000-4000-8000-0000000000d1'
/** What an agent job names when what fires it has no spec or document. */
const OWN_JOB = { jobSpecId: SPEC, target: 'requirements' as const }
const SCRIPT = '<script>alert(1)</script>'
const T0 = '2026-12-03T09:00:00.000Z'
const NOW = Date.parse('2026-12-04T09:00:00.000Z')

const RESTRICTIONS = {
  maxCostUsdPerRun: 1,
  maxRunsPerDay: 24,
  cloudTaskPermissionMode: 'safe',
  mayChangeWorkItemStatus: false,
  mayOpenPullRequests: false,
  webhookAllowedHosts: [],
  allowedSourceSlugs: [],
} as const satisfies Automation['restrictions']

function automation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: AUTOMATION,
    projectId: PROJECT,
    name: 'Nightly refine',
    enabled: true,
    state: 'active',
    pausedReason: null,
    trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Europe/London' },
    action: { type: 'agent_job', kind: 'refine' },
    restrictions: { ...RESTRICTIONS, webhookAllowedHosts: [], allowedSourceSlugs: [] },
    acceptedRestrictions: { ...RESTRICTIONS, webhookAllowedHosts: [], allowedSourceSlugs: [] },
    runAs: { userId: ANN, name: 'Ann Editor', acceptedAt: T0 },
    pendingRunAs: null,
    nextRunAt: '2026-12-04T10:00:00.000Z',
    lastRun: null,
    createdBy: { userId: ANN, name: 'Ann Editor' },
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  } as Automation
}

function run(overrides: Partial<AutomationRun> = {}): AutomationRun {
  return {
    test: false,
    id: RUN,
    automationId: AUTOMATION,
    status: 'succeeded',
    skippedReason: null,
    triggerSummary: { type: 'schedule', dueAt: T0 },
    chainDepth: 0,
    effectivePermissions: null,
    agentJobId: null,
    threadRef: null,
    webhookStatus: null,
    costUsd: null,
    errorCode: null,
    requestedBy: null,
    createdAt: T0,
    startedAt: '2026-12-03T09:00:02.000Z',
    finishedAt: '2026-12-03T09:01:07.000Z',
    ...overrides,
  }
}

const PERMISSIONS: AutomationEffectivePermissions = {
  runAsUserId: ANN,
  projectRole: 'editor',
  mayRunAgentJob: true,
  mayStartCloudTask: true,
  maySendWebhook: false,
  mayChangeWorkItemStatus: false,
  mayOpenPullRequests: false,
  cloudTaskPermissionMode: 'safe',
  maxCostUsd: 0.005,
  webhookAllowedHosts: [],
  allowedSourceSlugs: ['github-main'],
}

const tr = (key: string, values?: Record<string, string | number>) => en(key, values)
const words = (w: { key: string; values?: Record<string, unknown> } | null) => (w ? en(w.key, w.values) : null)

// ── words ───────────────────────────────────────────────────────────────────

describe('a trigger and an action in words', () => {
  test('a schedule reads as the desktop says it, with its time zone', () => {
    expect(words(triggerWords({ type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Europe/London' }, 'en', tr))).toBe('Every weekday at 09:00 (Europe/London)')
    expect(words(triggerWords({ type: 'schedule', cron: '*/15 * * * *', timezone: 'UTC' }, 'en', tr))).toBe('Every 15 minutes (UTC)')
    expect(words(triggerWords({ type: 'schedule', cron: '30 * * * *', timezone: 'UTC' }, 'en', tr))).toBe('Every hour at minute 30 (UTC)')
    expect(words(triggerWords({ type: 'schedule', cron: '0 8 * * 1,3', timezone: 'UTC' }, 'en', tr))).toBe('Every Mon, Wed at 08:00 (UTC)')
    expect(words(triggerWords({ type: 'schedule', cron: '0 6 1 * *', timezone: 'UTC' }, 'en', tr))).toBe('Every month on day 1 at 06:00 (UTC)')
    // anything else: the expression as written
    expect(words(triggerWords({ type: 'schedule', cron: '5 4 * 2 0', timezone: 'Asia/Kolkata' }, 'en', tr))).toBe('On the schedule 5 4 * 2 0 (Asia/Kolkata)')
  })

  test('the other triggers name what they wait for', () => {
    expect(words(triggerWords({ type: 'code_push', repositoryId: REPO, branches: [] }, 'en', tr, () => 'acme/api'))).toBe('A push to the default branch of acme/api')
    expect(words(triggerWords({ type: 'code_push', repositoryId: REPO, branches: ['main', 'release/*'] }, 'en', tr, () => null))).toBe('A push to main, release/* in a repository')
    // SYNC-1.1: only pushes that change a linked file
    expect(words(triggerWords({ type: 'code_push', repositoryId: REPO, branches: [], linkedFilesOnly: true }, 'en', tr, () => 'acme/api'))).toBe('A push to the default branch of acme/api that changes a linked file')
    expect(words(triggerWords({ type: 'code_push', repositoryId: REPO, branches: ['main'], linkedFilesOnly: true }, 'en', tr, () => 'acme/api'))).toBe('A push to main in acme/api that changes a linked file')
    expect(words(triggerWords({ type: 'code_push', repositoryId: REPO, branches: [], linkedFilesOnly: false }, 'en', tr, () => 'acme/api'))).toBe('A push to the default branch of acme/api')
    // RPO-14: release branches as well, those of the releases and those a pattern matches
    expect(words(triggerWords({ type: 'code_push', repositoryId: REPO, branches: [], releaseBranches: { ofReleases: true, patterns: ['hotfix/*'] } }, 'en', tr, () => 'acme/api'))).toBe(
      "A push to the default branch of acme/api, and the same on release branches: those the project's releases name, hotfix/*",
    )
    expect(words(triggerWords({ type: 'code_push', repositoryId: REPO, branches: ['main'], linkedFilesOnly: true, releaseBranches: { ofReleases: false, patterns: ['release/*'] } }, 'en', tr, () => 'acme/api'))).toBe(
      'A push to main in acme/api that changes a linked file, and the same on release branches: release/*',
    )
    expect(words(triggerWords({ type: 'document_created', kinds: ['requirements', 'design'] }, 'en', tr))).toBe('A document is created: Requirements, Design')
    expect(words(triggerWords({ type: 'document_created' }, 'en', tr))).toBe('A document is created')
    expect(words(triggerWords({ type: 'document_edited', quietMinutes: 10 }, 'en', tr))).toBe('A document is edited, 10 quiet minutes later')
    expect(words(triggerWords({ type: 'work_item_status', from: ['ready'], to: ['in_progress'] }, 'en', tr))).toBe(`A work item moves from ${en(WORK_ITEM_STATUS_KEYS.ready)} to ${en(WORK_ITEM_STATUS_KEYS.in_progress)}`)
    expect(words(triggerWords({ type: 'work_item_created', labels: ['bug', 'p1'] }, 'en', tr))).toBe('A work item is created with a label: bug, p1')
    expect(words(triggerWords({ type: 'knowledge_file_added' }, 'en', tr))).toBe('A knowledge file is added')
    expect(words(triggerWords({ type: 'knowledge_file_changed' }, 'en', tr))).toBe('A knowledge file has a new version')
    expect(words(triggerWords({ type: 'feedback_created' }, 'en', tr))).toBe('Feedback arrives')
    // TST-6: a project's Tests
    expect(words(triggerWords({ type: 'test_case_created' }, 'en', tr))).toBe('A test case is created')
    expect(words(triggerWords({ type: 'test_case_edited', quietMinutes: 15 }, 'en', tr))).toBe('A test case is edited, 15 quiet minutes later')
    expect(words(triggerWords({ type: 'test_run_completed' }, 'en', tr))).toBe('A test run ends')
    expect(words(triggerWords({ type: 'bug_reported' }, 'en', tr))).toBe('A bug is reported')
    expect(words(triggerWords({ type: 'once', runAt: '2026-12-24T18:00:00.000Z' }, 'en', tr))).toStartWith('Once, at ')
  })

  test('an approval trigger names its phases, a release nothing more', () => {
    expect(words(triggerWords({ type: 'review_requested' }, 'en', tr))).toBe('A review is asked for')
    expect(words(triggerWords({ type: 'review_requested', phases: ['design'] }, 'en', tr))).toBe('A review is asked for (Design)')
    expect(words(triggerWords({ type: 'phase_approved', phases: ['requirements', 'bugfix'] }, 'en', tr))).toBe('A document is approved (Requirements, Bugfix)')
    expect(words(triggerWords({ type: 'phase_reopened' }, 'en', tr))).toBe('An approved document is reopened')
    expect(words(triggerWords({ type: 'release_frozen' }, 'en', tr))).toBe('A release is frozen')
  })

  test('what started a run on an approval or a release, with a link to the frozen release', () => {
    const fired = (triggerSummary: AutomationRun['triggerSummary']) => words(firedWords({ triggerSummary, requestedBy: null }, 'en', tr, 'Somebody'))
    expect(fired({ type: 'phase_approved', phase: 'requirements', objectType: 'approval', objectId: SPEC })).toBe('A document was approved: Requirements')
    expect(fired({ type: 'review_requested', phase: 'tasks' })).toBe('A review was asked for: Tasks')
    expect(fired({ type: 'phase_reopened', phase: 'constructor' })).toBe(fired({ type: 'phase_reopened' }))
    expect(firedRecordLink({ triggerSummary: { type: 'release_frozen', releaseId: SPEC } }, ORG_SLUG, 'NEX')).toEqual({ href: `/o/${ORG_SLUG}/specs/NEX/releases/${SPEC}`, key: 'specs.automations.run.openRelease' })
    expect(firedRecordLink({ triggerSummary: { type: 'release_frozen', releaseId: '../x' } }, ORG_SLUG, 'NEX')).toBeNull()
  })

  test('a webhook is named by its host only: never its path, query or headers', () => {
    expect(words(actionWords({ type: 'webhook', url: { secretRef: 'SLACK_CHANNEL' }, method: 'POST', headers: {}, bodyTemplate: '' }, tr))).toBe('Webhook to the address in the secret SLACK_CHANNEL')
    expect(webhookHost('https://hooks.example.com/services/T0/B0/secret-token?key=abc')).toBe('hooks.example.com')
    expect(webhookHost('not a url')).toBe('')
    const shown = words(actionWords({ type: 'webhook', url: 'https://hooks.example.com/services/T0/B0/secret-token?key=abc', method: 'POST', headers: { Authorization: 'Bearer abc' }, bodyTemplate: '{}' }, tr))
    expect(shown).toBe('Webhook to hooks.example.com')
    expect(words(actionWords({ type: 'agent_job', kind: 'refine' }, tr))).toBe('Agent job: Refine')
    expect(words(actionWords({ type: 'agent_job', kind: 'later_kind' } as never, tr))).toBe(`Agent job: ${en('specs.agent.panel.kindOther')}`)
    expect(words(actionWords({ type: 'cloud_task', prompt: 'x', useTriggerWorkItem: true }, tr))).toBe('Cloud task on the work item')
  })
})

describe('state, status and reasons', () => {
  test("an automation's state and its tone", () => {
    expect(stateWords({ state: 'active', pausedReason: null })).toEqual({ key: 'specs.automations.state.active', tone: 'good' })
    expect(stateWords({ state: 'disabled', pausedReason: null }).tone).toBe('muted')
    expect(en(stateWords({ state: 'paused', pausedReason: 'run_as_left' }).key)).toBe('Paused: its person left')
    expect(en(stateWords({ state: 'paused', pausedReason: null }).key)).toBe('Paused after five failures in a row')
    expect(en(stateWords({ state: 'org_paused', pausedReason: null }).key)).toBe('Paused for the organisation')
    expect(stateWords({ state: 'project_read_only', pausedReason: 'failing' })).toEqual({ key: 'specs.automations.state.projectReadOnly', tone: 'muted' })
  })

  test('a run says why it was skipped, failed or canceled; a code the app does not know shows as the code', () => {
    expect(runReasonWords(run({ status: 'succeeded' }))).toBeNull()
    expect(runReasonWords(run({ status: 'running' }))).toBeNull()
    expect(words(runReasonWords(run({ status: 'skipped', skippedReason: 'loop_guard' })))).toContain('three levels deep')
    expect(words(runReasonWords(run({ status: 'skipped', skippedReason: 'daily_limit' })))).toContain('runs for today')
    // A quota that is used up says which one; a limit without a sentence of its own is not called a cost limit
    expect(words(runReasonWords(run({ status: 'skipped', skippedReason: 'quota_exceeded', errorCode: 'specs.agent_jobs.daily' })))).toContain("all of today's agent jobs")
    expect(words(runReasonWords(run({ status: 'skipped', skippedReason: 'quota_exceeded', errorCode: 'specs.agent.daily_cost' })))).toContain("today's cost limit")
    expect(words(runReasonWords(run({ status: 'skipped', skippedReason: 'quota_exceeded', errorCode: 'runner.seconds.monthly' })))).toContain('in a month')
    for (const status of ['skipped', 'failed'] as const) expect(words(runReasonWords(run({ status, ...(status === 'skipped' ? { skippedReason: 'quota_exceeded' as const } : {}), errorCode: 'specs.agent.daily_cost.held' })))).toBe("The agent did not start: its other work could have taken the rest of the day's cost limit. Run the automation again.")
    for (const errorCode of [null, 'storage.bytes.max']) expect(words(runReasonWords(run({ status: 'skipped', skippedReason: 'quota_exceeded', errorCode })))).toBe('Not run: your organisation reached a limit for agent jobs or cloud tasks.')
    expect(words(runReasonWords(run({ status: 'skipped', skippedReason: 'no_linked_documents' })))).toBe("Not run: the push changed no file that a document's code links point at.")
    expect(words(runReasonWords(run({ status: 'skipped', skippedReason: 'no_workspace' })))).toBe('Not run: the person this automation runs as has no cloud workspace that holds a repository of this project. The next run works once they have one.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'webhook_rejected', webhookStatus: 500 })))).toBe('The endpoint refused the webhook (500).')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'webhook_unreachable' })))).toBe('The endpoint could not be reached in time.')
    expect(words(runReasonWords(run({ status: 'canceled', errorCode: 'org_paused' })))).toContain('paused')
    expect(words(runReasonWords(run({ status: 'canceled', errorCode: 'project_archived' })))).toBe('Canceled: the project was archived.')
    expect(words(runReasonWords(run({ status: 'canceled', errorCode: 'project_read_only' })))).toBe('Canceled: the system of this project was switched off, so the project can only be read.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'budget_reached' })))).toContain('cost limit')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'specs.agent.daily_cost' })))).toContain("reached today's cost limit")
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'job_running' })))).toBe('The agent is already working on this document. Wait for that job to finish or cancel it.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'phase_approved' })))).toContain('Reopen it')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'something_new' })))).toBe('It ended with an error. Its code, for support: something_new.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: SCRIPT })))).toBe(`It ended with an error. Its code, for support: ${SCRIPT}.`)
  })

  test('QAL-1: every code that the server writes has words of its own, whatever ran and whether it began', () => {
    const chat = { agentChatId: '0190a1b2-0000-7000-8000-0000000000c1', agentChatMessageId: '0190a1b2-0000-7000-8000-0000000000c2' }
    const kinds = [{}, { threadRef: chat }, { agentJobId: '0190a1b2-0000-7000-8000-0000000000d1' }, { threadRef: { cloudRunId: '0190a1b2-0000-7000-8000-0000000000e1' } }]
    // what a run that began is refused with keeps the reason of a run that did not (`continuationRefusalEnd`)
    const refused = [...AUTOMATION_SKIP_REASONS.filter((r) => ['quota_exceeded', 'feature_disabled', 'no_workspace', 'not_permitted'].includes(r)), 'storage.bytes.max', 'chat_full', 'item_closed', 'assigned_to_other', 'waits_for_open', 'run_active', 'unavailable']
    const codes = [...new Set([...AUTOMATION_RUN_ERROR_CODES, ...AGENT_CHAT_ERROR_CODES, ...Object.keys(AGENT_JOB_ERRORS), ...Object.keys(CLOUD_RUN_ERRORS), ...refused])]
    expect(codes.length).toBeGreaterThan(50)
    for (const status of ['failed', 'canceled'] as const) {
      for (const kind of kinds) expect(codes.filter((errorCode) => runReasonWords(run({ status, errorCode, ...kind }))!.key === 'specs.automations.runErrors.other')).toEqual([])
    }
    // no word of the code in any of them
    for (const errorCode of codes) expect(words(runReasonWords(run({ status: 'failed', errorCode })))).not.toMatch(/[a-z]_[a-z]|\{\{|\bspecs\./)
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'not_permitted' })))).toBe('The agent could not go on: the person this automation runs as, or its restrictions, do not allow it any more.')
  })

  test("AUTO-1: an agent prompt run's answer codes read as the agent's; the same codes of a cloud task keep their words", () => {
    const chat = { agentChatId: '0190a1b2-0000-7000-8000-0000000000c1', agentChatMessageId: '0190a1b2-0000-7000-8000-0000000000c2' }
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'turn_failed', threadRef: chat })))).toBe('The agent could not finish its answer.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'timeout', threadRef: chat })))).toBe('The agent took too long and was stopped.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'cost_limit', threadRef: chat })))).toBe('The run reached its cost limit and was stopped.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'runner_unavailable', threadRef: chat })))).toBe('No agent was free to run it.')
    expect(words(runReasonWords(run({ status: 'canceled', errorCode: 'org_paused', threadRef: chat })))).toContain('paused')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'turn_failed', threadRef: { cloudRunId: chat.agentChatId } })))).toBe('The cloud task failed.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'timeout' })))).toBe('The agent took too long and was stopped.')
    // a cloud task's own codes, in the words of its panel on a work item, also of one that was refused before it had an id
    const cloud = { cloudRunId: chat.agentChatId }
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'thread_failed', threadRef: cloud })))).toBe('The thread failed.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'folder_not_trusted', threadRef: cloud })))).toContain('not trusted in the workspace yet')
    expect(words(runReasonWords(run({ status: 'canceled', errorCode: 'stopped_by_person', threadRef: cloud })))).toBe('A person stopped it.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'thread_failed' })))).toBe('The thread failed.')
    const job = chat.agentChatId
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'timeout', agentJobId: job })))).toBe('The agent took too long and was stopped. No changes were suggested.')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'no_verdict', agentJobId: job })))).toContain('held no verdict')
    expect(words(runReasonWords(run({ status: 'failed', errorCode: 'agent_not_ready' })))).toContain('The agent has no AI connection to work with.')
  })

  test('a run is going while queued or running', () => {
    expect(runIsGoing({ status: 'queued' })).toBe(true)
    expect(runIsGoing({ status: 'running' })).toBe(true)
    for (const status of ['succeeded', 'failed', 'skipped', 'canceled'] as const) expect(runIsGoing({ status })).toBe(false)
  })

  test('the banner says since when and by whom; a deleted account is named so', () => {
    expect(pauseWords(null, 'en', 'x')).toBeNull()
    expect(words(pauseWords({ pausedAt: T0, pausedBy: { userId: BOB, name: 'Bob Admin' } }, 'en', 'a deleted account'))).toContain('by Bob Admin')
    expect(words(pauseWords({ pausedAt: T0, pausedBy: null }, 'en', 'a deleted account'))).toContain('by a deleted account')
  })
})

describe('who may do what', () => {
  test('Editors, Admins and Owners manage; only Admins and Owners set the risky settings', () => {
    expect(rightsOf('owner')).toEqual({ canManage: true, canSetRisky: true })
    expect(rightsOf('admin')).toEqual({ canManage: true, canSetRisky: true })
    expect(rightsOf('editor')).toEqual({ canManage: true, canSetRisky: false })
    expect(rightsOf('commenter')).toEqual({ canManage: false, canSetRisky: false })
    expect(rightsOf('viewer')).toEqual({ canManage: false, canSetRisky: false })
    expect(rightsOf(null)).toEqual({ canManage: false, canSetRisky: false })
  })

  test('only the member asked presses Take over', () => {
    const a = automation({ pendingRunAs: { userId: BOB, name: 'Bob Admin' } })
    expect(mayTakeOver(a, BOB)).toBe(true)
    expect(mayTakeOver(a, ANN)).toBe(false)
    expect(mayTakeOver(a, null)).toBe(false)
    expect(mayTakeOver(automation(), ANN)).toBe(false)
  })
})

// ── the editor ──────────────────────────────────────────────────────────────

describe('the draft and the body it sends', () => {
  test('a new automation starts every weekday at 09:00 in the browser zone, as an agent job run by me', () => {
    const d = draftOf(null, ANN, 'Asia/Kolkata')
    expect(d).toMatchObject({ name: '', triggerType: 'schedule', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata', actionType: 'agent_job', jobKind: 'refine', runAsUserId: ANN, maxCostUsdPerRun: '1', cloudTaskPermissionMode: 'safe' })
    // its time names no spec: an agent job is given its own, else every run could only fail
    expect(bodyOf(d)).toEqual({ ok: false, fields: ['name', 'jobSpecId', 'target'] })
    const ok = bodyOf({ ...d, ...OWN_JOB, name: '  Weekday refine  ' })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.body.name).toBe('Weekday refine')
      expect(ok.body.trigger).toEqual({ type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' })
      expect(ok.body.action).toEqual({ type: 'agent_job', kind: 'refine', specId: SPEC, target: 'requirements' })
    }
  })

  test('read again while a run is going, the form keeps what was typed; a form nothing was typed in follows what was read', () => {
    const read = automation()
    const shown = formAfterRead(null, read, ANN, 'UTC')
    expect(shown).toEqual(filledForm(read, ANN, 'UTC'))
    const typed = { ...shown, draft: { ...shown.draft, name: 'Night words', headers: [{ name: 'Authorization', value: 'TOKEN', secret: true }] } }
    // a run was recorded, or the automation was turned off: nothing the form shows changed
    const later = automation({ state: 'disabled', enabled: false, updatedAt: '2026-12-04T09:00:05.000Z' })
    expect(formAfterRead(typed, later, ANN, 'UTC')).toEqual({ from: later, draft: typed.draft })
    expect(formAfterRead(shown, automation({ name: 'Renamed' }), ANN, 'UTC').draft.name).toBe('Renamed')
  })

  test('what somebody else changed meanwhile is not replaced: the form stays filled from the version before it, so the save is refused', () => {
    const read = automation()
    const shown = filledForm(read, ANN, 'UTC')
    const typed = { ...shown, draft: { ...shown.draft, name: 'Night words' } }
    const theirs = automation({ name: 'Renamed', updatedAt: '2026-12-04T09:00:05.000Z' })
    expect(formAfterRead(typed, theirs, ANN, 'UTC')).toEqual(typed)
  })

  test('an agent job names its spec and document when what fires it names none; the kinds other than Refine send the spec alone', () => {
    const base = { ...draftOf(null, ANN, 'UTC'), name: 'x' }
    const fields = (over: Partial<AutomationDraft>) => {
      const r = bodyOf({ ...base, ...over })
      return r.ok ? r.body.action : r.fields
    }
    expect(fields({ triggerType: 'knowledge_file_added', target: 'design' })).toEqual(['jobSpecId'])
    expect(fields({ triggerType: 'work_item_created' })).toEqual(['target'])
    expect(fields({ triggerType: 'document_edited' })).toEqual({ type: 'agent_job', kind: 'refine' })
    // a spec of its own: its document is not "the one the trigger is about"
    expect(fields({ triggerType: 'document_edited', jobSpecId: SPEC })).toEqual(['target'])
    // no agent job works on a product document
    expect(fields({ triggerType: 'document_edited', kinds: ['product'] })).toEqual(['jobSpecId'])
    // a steering document is the project's own
    expect(fields({ target: 'steering-tech' })).toEqual({ type: 'agent_job', kind: 'refine', target: 'steering-tech' })
    // what the form keeps of a Refine is not sent with another kind, which takes neither
    expect(fields({ ...OWN_JOB, jobKind: 'analyze_requirements', instruction: 'Look at the limits' })).toEqual({ type: 'agent_job', kind: 'analyze_requirements', specId: SPEC })
  })

  test('an existing automation round-trips: its draft sends what it is', () => {
    const a = automation({
      trigger: { type: 'work_item_status', from: ['ready'], to: ['in_progress'] },
      action: { type: 'cloud_task', prompt: 'Fix the item', useTriggerWorkItem: true },
      restrictions: { ...RESTRICTIONS, maxCostUsdPerRun: 2.5, mayChangeWorkItemStatus: true, webhookAllowedHosts: [], allowedSourceSlugs: ['github-main'] },
      pendingRunAs: { userId: BOB, name: 'Bob Admin' },
    })
    const d = draftOf(a, ANN, 'UTC')
    expect(d.runAsUserId).toBe(BOB)
    const checked = bodyOf(d)
    expect(checked.ok).toBe(true)
    if (checked.ok) {
      expect(checked.body.trigger).toEqual(a.trigger)
      expect(checked.body.action).toEqual(a.action)
      expect(checked.body.restrictions).toMatchObject({ maxCostUsdPerRun: 2.5, mayChangeWorkItemStatus: true, allowedSourceSlugs: ['github-main'] })
    }
  })

  test('each bad field is named, in the form order (an unknown time zone too)', () => {
    const d: AutomationDraft = { ...draftOf(null, ANN, 'UTC'), ...OWN_JOB, name: 'x', cron: 'every day', timezone: 'Mars/Olympus', maxCostUsdPerRun: '-1', maxRunsPerDay: '0' }
    const checked = bodyOf(d)
    expect(checked.ok).toBe(false)
    if (!checked.ok) expect(checked.fields).toEqual(['cron', 'timezone', 'maxCostUsdPerRun', 'maxRunsPerDay'])
  })

  test('LRN-1: the limit of a month is kept, may be left out, holds at least one run, and is nothing of a webhook', () => {
    const base: AutomationDraft = { ...draftOf(null, ANN, 'UTC'), ...OWN_JOB, name: 'x' }
    const month = (over: Partial<AutomationDraft>) => {
      const checked = bodyOf({ ...base, ...over })
      return checked.ok ? checked.body.restrictions.maxCostUsdPerMonth : checked.fields
    }
    expect(base.maxCostUsdPerMonth).toBe('')
    expect(month({})).toBeUndefined()
    expect(month({ maxCostUsdPerMonth: ' ' })).toBeUndefined()
    expect(month({ maxCostUsdPerMonth: '20' })).toBe(20)
    expect(month({ maxCostUsdPerMonth: '1', maxCostUsdPerRun: '1' })).toBe(1)
    for (const bad of ['0.99', '0', '-5', '100001', 'much']) expect([bad, month({ maxCostUsdPerMonth: bad, maxCostUsdPerRun: '1' })]).toEqual([bad, ['maxCostUsdPerMonth']])
    // the form of an automation that has one shows it, and saving something else keeps it
    const saved = automation({ restrictions: { ...automation().restrictions, maxCostUsdPerMonth: 12.5 } })
    const d = draftOf(saved, ANN, 'UTC')
    expect(d.maxCostUsdPerMonth).toBe('12.5')
    const again = bodyOf({ ...d, ...OWN_JOB, name: 'Another name' })
    expect(again.ok && again.body.restrictions.maxCostUsdPerMonth).toBe(12.5)
    const hook = bodyOf({ ...base, actionType: 'webhook', url: 'https://hooks.example.com/x', webhookAllowedHosts: 'hooks.example.com', maxCostUsdPerMonth: '0.1' })
    expect(hook.ok && 'maxCostUsdPerMonth' in hook.body.restrictions).toBe(false)
  })

  test('a webhook keeps a secret header as a reference, and a bad secret name is the headers field', () => {
    const base: AutomationDraft = { ...draftOf(null, ANN, 'UTC'), name: 'Ping', actionType: 'webhook', url: 'https://hooks.example.com/x', bodyTemplate: '{"run":"{{event.runId}}"}', webhookAllowedHosts: 'Hooks.Example.com' }
    const ok = bodyOf({ ...base, headers: [{ name: 'Authorization', value: 'HOOK_TOKEN', secret: true }, { name: 'X-Team', value: 'specs', secret: false }, { name: ' ', value: 'ignored', secret: false }] })
    expect(ok.ok).toBe(true)
    if (ok.ok && ok.body.action.type === 'webhook') {
      expect(ok.body.action.headers).toEqual({ Authorization: { secretRef: 'HOOK_TOKEN' }, 'X-Team': 'specs' })
      expect(ok.body.restrictions.webhookAllowedHosts).toEqual(['hooks.example.com'])
    }
    const bad = bodyOf({ ...base, headers: [{ name: 'Authorization', value: 'not a name!', secret: true }] })
    expect(bad).toEqual({ ok: false, fields: ['headers'] })
    expect(bodyOf({ ...base, url: 'http://hooks.example.com/x' })).toEqual({ ok: false, fields: ['url'] })
  })

  test("TST-6: the Tests triggers send their type alone, a case edit its quiet minutes; a saved one opens as it is", () => {
    // a Tests trigger names no spec, so the (default) agent job names its own
    const base = { ...draftOf(null, ANN, 'UTC'), name: 'On tests', jobSpecId: SPEC, target: 'requirements' }
    for (const triggerType of ['test_case_created', 'test_run_completed', 'bug_reported'] as const) {
      const ok = bodyOf({ ...base, triggerType })
      expect(ok.ok && ok.body.trigger).toEqual({ type: triggerType })
    }
    const edited = bodyOf({ ...base, triggerType: 'test_case_edited', quietMinutes: '30' })
    expect(edited.ok && edited.body.trigger).toEqual({ type: 'test_case_edited', quietMinutes: 30 })
    expect(bodyOf({ ...base, triggerType: 'test_case_edited', quietMinutes: '4' })).toEqual({ ok: false, fields: ['quietMinutes'] })
    expect(bodyOf({ ...base, triggerType: 'test_case_edited', quietMinutes: '' })).toEqual({ ok: false, fields: ['quietMinutes'] })
    const saved = automation({ trigger: { type: 'test_case_edited', quietMinutes: 45 }, action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: SPEC } })
    const d = draftOf(saved, ANN, 'UTC')
    expect([d.triggerType, d.quietMinutes, d.jobSpecId, d.target]).toEqual(['test_case_edited', '45', SPEC, 'requirements'])
    const again = bodyOf(d)
    expect(again.ok && again.body.trigger).toEqual({ type: 'test_case_edited', quietMinutes: 45 })
  })

  test('TST-6: an agent job on a Tests trigger names its spec, and a refine its document; the other actions and triggers are as before', () => {
    const base = { ...draftOf(null, ANN, 'UTC'), name: 'On tests' }
    for (const triggerType of ['test_case_created', 'test_case_edited', 'test_run_completed', 'bug_reported'] as const) {
      // the new draft's refine: neither the spec nor the document
      expect(bodyOf({ ...base, triggerType })).toEqual({ ok: false, fields: ['jobSpecId', 'target'] })
      expect(bodyOf({ ...base, triggerType, jobSpecId: SPEC })).toEqual({ ok: false, fields: ['target'] })
      expect(bodyOf({ ...base, triggerType, target: 'design' })).toEqual({ ok: false, fields: ['jobSpecId'] })
      const ok = bodyOf({ ...base, triggerType, jobSpecId: SPEC, target: 'design' })
      expect(ok.ok && ok.body.action).toEqual({ type: 'agent_job', kind: 'refine', target: 'design', specId: SPEC })
      // the other kinds need the spec only
      expect(bodyOf({ ...base, triggerType, jobKind: 'analyze_requirements' })).toEqual({ ok: false, fields: ['jobSpecId'] })
      expect(bodyOf({ ...base, triggerType, jobKind: 'check_against_code', jobSpecId: SPEC }).ok).toBe(true)
      // a turn of the agent, a cloud task and a webhook need nothing more
      expect(bodyOf({ ...base, triggerType, actionType: 'agent_prompt', agentInstructions: 'Triage it.' }).ok).toBe(true)
      expect(bodyOf({ ...base, triggerType, actionType: 'cloud_task', prompt: 'Write the test.' }).ok).toBe(true)
      expect(bodyOf({ ...base, triggerType, actionType: 'webhook', url: 'https://hooks.example.com/t', webhookAllowedHosts: 'hooks.example.com' }).ok).toBe(true)
    }
    // another trigger still takes the trigger's spec and document
    expect(bodyOf({ ...base, triggerType: 'document_edited' }).ok).toBe(true)
    // a server's 400 at the spec or the document kind is shown under that field
    expect(fieldOfPath(['body', 'action', 'specId'])).toBe('jobSpecId')
    expect(fieldOfPath(['body', 'action', 'documentId'])).toBe('jobSpecId')
    expect(fieldOfPath(['body', 'action', 'target'])).toBe('target')
  })

  test("SYNC-1.1: a push trigger's linkedFilesOnly survives an edit, and is left out when off", () => {
    const base = { ...draftOf(null, ANN, 'UTC'), ...OWN_JOB, name: 'Drift', triggerType: 'code_push' as const, repositoryId: REPO }
    const on = bodyOf({ ...base, linkedFilesOnly: true })
    expect(on.ok && on.body.trigger).toEqual({ type: 'code_push', repositoryId: REPO, branches: [], linkedFilesOnly: true })
    const off = bodyOf({ ...base, linkedFilesOnly: false })
    expect(off.ok && off.body.trigger).toEqual({ type: 'code_push', repositoryId: REPO, branches: [] })
    // an automation saved with it opens with the box ticked, and one saved before SYNC-1.1 without it
    const saved = { trigger: { type: 'code_push', repositoryId: REPO, branches: ['main'], linkedFilesOnly: true } } as unknown as Parameters<typeof draftOf>[0]
    expect(draftOf(saved, ANN, 'UTC').linkedFilesOnly).toBe(true)
    const older = { trigger: { type: 'code_push', repositoryId: REPO, branches: ['main'] } } as unknown as Parameters<typeof draftOf>[0]
    expect(draftOf(older, ANN, 'UTC').linkedFilesOnly).toBe(false)
    expect(draftOf(null, ANN, 'UTC').linkedFilesOnly).toBe(false)
  })

  test('AUT-2: a run of tests that starts it only when something failed survives an edit, and is left out when off', () => {
    const base = { ...draftOf(null, ANN, 'UTC'), name: 'Red', triggerType: 'test_run_completed' as const, actionType: 'agent_prompt' as const, agentInstructions: 'Look at it.' }
    const on = bodyOf({ ...base, failedOnly: true })
    expect(on.ok && on.body.trigger).toEqual({ type: 'test_run_completed', failedOnly: true })
    const off = bodyOf({ ...base, failedOnly: false })
    expect(off.ok && off.body.trigger).toEqual({ type: 'test_run_completed' })
    // the box belongs to a run of tests only
    const other = bodyOf({ ...base, triggerType: 'bug_reported', failedOnly: true })
    expect(other.ok && other.body.trigger).toEqual({ type: 'bug_reported' })
    const saved = (trigger: unknown) => draftOf({ trigger } as unknown as Parameters<typeof draftOf>[0], ANN, 'UTC')
    expect([saved({ type: 'test_run_completed', failedOnly: true }).failedOnly, saved({ type: 'test_run_completed' }).failedOnly]).toEqual([true, false])
    expect(words(triggerWords({ type: 'test_run_completed', failedOnly: true }, 'en', tr))).toBe('A test run ends and something in it failed')
    expect(words(triggerWords({ type: 'test_run_completed' }, 'en', tr))).toBe('A test run ends')
  })

  test('RPO-14: the release branches of a push survive an edit, are left out when off, and need the releases or a pattern', () => {
    const base = { ...draftOf(null, ANN, 'UTC'), ...OWN_JOB, name: 'Drift', triggerType: 'code_push' as const, repositoryId: REPO }
    expect([base.releaseBranches, base.ofReleases, base.releasePatterns]).toEqual([false, true, ''])
    const trigger = (over: Partial<AutomationDraft>) => {
      const r = bodyOf({ ...base, ...over })
      return r.ok ? r.body.trigger : r.fields
    }
    expect(trigger({})).toEqual({ type: 'code_push', repositoryId: REPO, branches: [] })
    expect(trigger({ releaseBranches: true })).toEqual({ type: 'code_push', repositoryId: REPO, branches: [], releaseBranches: { ofReleases: true, patterns: [] } })
    expect(trigger({ releaseBranches: true, ofReleases: false, releasePatterns: ' release/* \n\nhotfix/*' })).toEqual({ type: 'code_push', repositoryId: REPO, branches: [], releaseBranches: { ofReleases: false, patterns: ['release/*', 'hotfix/*'] } })
    // neither: named under the patterns; the patterns of a box that is off are not sent
    expect(trigger({ releaseBranches: true, ofReleases: false })).toEqual(['releasePatterns'])
    expect(trigger({ releaseBranches: false, releasePatterns: 'release/*' })).toEqual({ type: 'code_push', repositoryId: REPO, branches: [] })
    expect(fieldOfPath(['trigger', 'releaseBranches', 'patterns', 0])).toBe('releasePatterns')
    const saved = { trigger: { type: 'code_push', repositoryId: REPO, branches: [], releaseBranches: { ofReleases: false, patterns: ['release/*', 'hotfix/*'] } } } as unknown as Parameters<typeof draftOf>[0]
    const opened = draftOf(saved, ANN, 'UTC')
    expect([opened.releaseBranches, opened.ofReleases, opened.releasePatterns]).toEqual([true, false, 'release/*\nhotfix/*'])
  })

  test('a once trigger needs a time; a push needs a repository; a status trigger a target status', () => {
    const base = { ...draftOf(null, ANN, 'UTC'), ...OWN_JOB, name: 'x' }
    expect(bodyOf({ ...base, triggerType: 'once', runAt: '' })).toEqual({ ok: false, fields: ['runAt'] })
    expect(bodyOf({ ...base, triggerType: 'code_push', repositoryId: '' })).toEqual({ ok: false, fields: ['repositoryId'] })
    expect(bodyOf({ ...base, triggerType: 'work_item_status', statusTo: [] })).toEqual({ ok: false, fields: ['statusTo'] })
    expect(bodyOf({ ...base, triggerType: 'once', runAt: '2026-12-24T18:00' }).ok).toBe(true)
  })

  test('numbers with a comma are what they say, and what cannot be read is never taken for an empty field, which means no limit (#2524)', () => {
    const base = { ...draftOf(null, ANN, 'UTC'), name: 'x', triggerType: 'work_item_labeled' as const, labels: 'build it', actionType: 'cloud_task' as const, prompt: 'Build it.', useTriggerWorkItem: true }
    const sent = (over: Partial<AutomationDraft>) => {
      const r = bodyOf({ ...base, ...over })
      return r.ok ? r.body.restrictions : r.fields
    }
    expect(sent({ maxCostUsdPerRun: '2,50', maxCostUsdPerDay: '12,5', maxCostUsdPerMonth: '1 000', maxAtOnce: ' 2 ', maxRunsPerDay: '１５' })).toMatchObject({ maxCostUsdPerRun: 2.5, maxCostUsdPerDay: 12.5, maxCostUsdPerMonth: 1000, maxAtOnce: 2, maxRunsPerDay: 15 })
    expect(sent({ maxCostUsdPerRun: '0,50' })).toMatchObject({ maxCostUsdPerRun: 0.5 })
    for (const typed of ['1e', '5-', '200 USD', '1,500', '1.500', '-1', '0']) {
      for (const field of ['maxCostUsdPerRun', 'maxCostUsdPerDay', 'maxCostUsdPerMonth'] as const) expect(`${typed} ${field}: ${JSON.stringify(sent({ [field]: typed }))}`).toBe(`${typed} ${field}: ["${field}"]`)
    }
    for (const typed of ['1,5', '1.5', '2 items', '0', '-2']) {
      for (const field of ['maxRunsPerDay', 'maxAtOnce'] as const) expect(`${typed} ${field}: ${JSON.stringify(sent({ [field]: typed }))}`).toBe(`${typed} ${field}: ["${field}"]`)
    }
    // empty is no limit, where that is offered
    const none = sent({ maxCostUsdPerDay: '', maxCostUsdPerMonth: ' ', maxAtOnce: '' })
    expect([Array.isArray(none), 'maxCostUsdPerDay' in none, 'maxCostUsdPerMonth' in none, 'maxAtOnce' in none]).toEqual([false, false, false, false])
    expect(sent({ maxCostUsdPerRun: '', maxRunsPerDay: '' })).toEqual(['maxCostUsdPerRun', 'maxRunsPerDay'])
    // what was saved with three places after the point is read again as the same amount
    const opened = draftOf(automation({ restrictions: { ...DEFAULT_AUTOMATION_RESTRICTIONS, maxCostUsdPerRun: 1.125 } }), ANN, 'UTC')
    expect(opened.maxCostUsdPerRun).toBe('1.1250')
    expect(sent({ maxCostUsdPerRun: opened.maxCostUsdPerRun })).toMatchObject({ maxCostUsdPerRun: 1.125 })
  })

  test("a server's 400 path names the field", () => {
    expect(fieldOfPath(['body', 'trigger', 'cron'])).toBe('cron')
    expect(fieldOfPath(['trigger', 'to'])).toBe('statusTo')
    expect(fieldOfPath(['action', 'url'])).toBe('url')
    expect(fieldOfPath(['restrictions', 'allowedSourceSlugs', 0])).toBe('allowedSourceSlugs')
    expect(fieldOfPath(['somethingElse'])).toBeNull()
  })
})

describe('the sentence of a failed call', () => {
  const err = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) })
  test('the limit that the server holds is the one that is said, and the mark goes with an amount below it', () => {
    const refused = (details: Record<string, unknown>) => automationProblem(err(400, 'validation_failed', [{ path: 'body.restrictions.maxCostUsdPerRun', message: 'must be at most 50', ...details }] as never))
    expect(refused({ max: 50, of: 'cloud_run' })).toEqual({ key: 'specs.automations.editor.fix', draftField: 'maxCostUsdPerRun', most: { usd: 50, of: 'cloud_run' } })
    // an older server says no number
    expect(refused({})).toEqual({ key: 'specs.automations.editor.fix', draftField: 'maxCostUsdPerRun' })
    const draft = { ...draftOf(null, ANN, 'UTC'), ...OWN_JOB, name: 'x', maxCostUsdPerRun: '250' }
    const most = { usd: 50, of: 'cloud_run' } as const
    expect(stillWrong(['maxCostUsdPerRun'], draft, { ...draft, maxCostUsdPerRun: '51' }, most)).toEqual(['maxCostUsdPerRun'])
    expect(stillWrong(['maxCostUsdPerRun'], draft, { ...draft, maxCostUsdPerRun: '2,50' }, most)).toEqual([])
    // the next save asks the server again
    expect(bodyOf(draft).ok).toBe(true)
  })

  test('the cases the editor meets, each under its field when it has one', () => {
    expect(automationProblem(err(403, 'forbidden', { reason: 'risky_setting' }))).toEqual({ key: 'specs.automations.errors.riskySetting' })
    expect(automationProblem(err(403, 'forbidden', { reason: 'admins_only' }))).toEqual({ key: 'specs.automations.errors.adminsOnlyLearning' })
    expect(automationProblem(err(403, 'forbidden', { reason: 'not_requested' }))).toEqual({ key: 'specs.automations.errors.notRequested' })
    expect(words(automationProblem(err(409, 'conflict', { reason: 'run_as_no_access' })))).toContain('Ask a member to take it over first.')
    expect(automationProblem(err(422, 'invalid_action'))).toEqual({ key: 'specs.automations.errors.invalidAction', draftField: 'jobKind' })
    expect(automationProblem(err(422, 'webhook_refused'))).toEqual({ key: 'specs.automations.errors.webhookRefused', draftField: 'url' })
    expect(words(automationProblem(err(422, 'limit_reached', { max: 100 })))).toBe('There are already 100 automations here. Delete one to add another.')
    expect(automationProblem(err(409, 'version_conflict')).key).toBe('specs.automations.errors.versionConflict')
    expect(automationProblem(err(400, 'validation_failed', [{ path: 'body.trigger.cron', message: 'bad' }]))).toEqual({ key: 'specs.automations.editor.fix', draftField: 'cron' })
    // anything else as the Specs pages word it
    expect(automationProblem(err(403, 'forbidden')).key).not.toStartWith('specs.automations.')
  })
})

// ── a run's page ────────────────────────────────────────────────────────────

describe("a run's words", () => {
  test('what started it, from its summary of ids and codes', () => {
    const fired = (summary: AutomationRun['triggerSummary'], requestedBy: AutomationRun['requestedBy'] = null) => words(firedWords({ triggerSummary: summary, requestedBy }, 'en', tr, 'a deleted account'))
    expect(fired({ type: 'manual' }, { userId: ANN, name: 'Ann Editor' })).toBe('Run now, by Ann Editor')
    expect(fired({ type: 'manual' })).toBe('Run now, by a deleted account')
    expect(fired({ type: 'schedule', dueAt: T0 })).toStartWith('Its schedule, due ')
    expect(fired({ type: 'code_push', deliveryId: 'd1', commit: '0123456789abcdef0123' })).toBe('A push, commit 0123456789ab')
    expect(fired({ type: 'code_push', deliveryId: 'd1', commit: '0123456789abcdef0123', branch: 'release/5', mainBranch: 'main' })).toBe('A push to release/5, commit 0123456789ab')
    expect(fired({ type: 'work_item_status', statusFrom: 'ready', statusTo: 'in_progress' })).toBe(`A work item moved from ${en(WORK_ITEM_STATUS_KEYS.ready)} to ${en(WORK_ITEM_STATUS_KEYS.in_progress)}`)
    expect(fired({ type: 'work_item_status', statusTo: SCRIPT })).toBe(en('specs.automations.triggerType.workItemStatus'))
    expect(fired({ type: 'feedback_created', activityId: 'a1' })).toBe('Feedback arrives')
    expect(fired({ type: SCRIPT })).toBe('Its trigger')
    // SYNC-1.2: the first check asked for when the automation was added, with how many documents it reads
    expect(fired({ type: 'first_run', repositoryId: REPO, documents: 3 }, { userId: ANN, name: 'Ann Editor' })).toBe('The first check Ann Editor asked for when adding it: 3 design documents')
    expect(fired({ type: 'first_run', documents: 1 }, { userId: ANN, name: 'Ann Editor' })).toBe('The first check Ann Editor asked for when adding it: 1 design document')
    expect(fired({ type: 'first_run', documents: SCRIPT })).toBe('The first check a deleted account asked for when adding it')
  })

  test('TST-6: a Tests trigger names its case or bug by key, and a run by its counts; anything odd falls back to the trigger', () => {
    const fired = (summary: AutomationRun['triggerSummary']) => words(firedWords({ triggerSummary: summary, requestedBy: null }, 'en', tr, 'a deleted account'))
    expect(fired({ type: 'test_case_created', caseId: RUN, case: 'TC-12', caseNumber: 12 })).toBe('TC-12 was created')
    expect(fired({ type: 'test_case_edited', caseId: RUN, case: 'TC-12', lastEditAt: T0 })).toStartWith('Edits to TC-12 that stopped at ')
    expect(fired({ type: 'bug_reported', bugId: RUN, bug: 'BUG-3' })).toBe('BUG-3 was reported')
    expect(fired({ type: 'test_run_completed', testRunId: RUN, pass: 1200, fail: 3, blocked: 1, skipped: 2, invalid: 0, untested: 4 })).toBe('A test run ended: 1,200 passed, 3 failed, 7 other')
    // SWI-2: the message that is sorted
    expect(fired({ type: 'feedback_created', objectType: 'feedback_item', objectId: RUN, feedback: 'FB-2' })).toBe('FB-2 arrived')
    // a key that is not one, or markup, is never shown
    expect(fired({ type: 'feedback_created', feedback: SCRIPT })).toBe(fired({ type: 'feedback_created' }))
    expect(fired({ type: 'test_case_created', case: SCRIPT })).toBe('A test case is created')
    expect(fired({ type: 'bug_reported', bug: 'BUG-0' })).toBe('A bug is reported')
    expect(fired({ type: 'test_run_completed', testRunId: RUN, pass: -1, fail: 2 })).toBe('A test run ends')
    expect(fired({ type: 'test_case_edited', case: 'TC-2' })).toBe('A test case is edited')
  })

  test('TST-6: the run page links the case, the test run or the bug it names', () => {
    const link = (summary: AutomationRun['triggerSummary']) => firedRecordLink({ triggerSummary: summary }, ORG_SLUG, 'NEX')
    expect(link({ type: 'test_case_edited', case: 'TC-12' })).toEqual({ href: '/o/acme-dev/specs/NEX/tests/cases/12', key: 'specs.automations.run.openCase', values: { case: 'TC-12' } })
    expect(link({ type: 'bug_reported', bug: 'BUG-3' })).toEqual({ href: '/o/acme-dev/specs/NEX/tests/bugs/3', key: 'specs.automations.run.openBug', values: { bug: 'BUG-3' } })
    expect(link({ type: 'test_run_completed', testRunId: RUN })?.href).toBe(`/o/acme-dev/specs/NEX/tests/runs/${RUN}`)
    expect(link({ type: 'test_run_completed', testRunId: '../../settings' })).toBeNull()
    expect(link({ type: 'feedback_created', feedback: 'FB-2' })).toEqual({ href: '/o/acme-dev/specs/NEX/feedback/FB-2', key: 'specs.automations.run.openFeedback', values: { feedback: 'FB-2' } })
    expect(link({ type: 'feedback_created', feedback: SCRIPT })).toBeNull()
    expect(link({ type: 'bug_reported', bug: SCRIPT })).toBeNull()
    expect(link({ type: 'work_item_created', objectId: RUN })).toBeNull()
  })

  test('duration, cost and the cloud run of a cloud task', () => {
    expect(runDuration(run())).toBe('1m 05s')
    expect(runDuration(run({ startedAt: T0, finishedAt: '2026-12-03T09:00:09.400Z' }))).toBe('9s')
    expect(runDuration(run({ finishedAt: null }))).toBeNull()
    expect(usdWords(0.005)).toBe('$0.0050')
    expect(usdWords(1.5)).toBe('$1.50')
    expect(cloudRunIdOf(run({ threadRef: { cloudRunId: RUN } }))).toBe(RUN)
    expect(cloudRunIdOf(run({ threadRef: { cloudRunId: 7 } }))).toBeNull()
    expect(cloudRunIdOf(run())).toBeNull()
  })

  test('what a run was allowed, line by line', () => {
    const lines = permissionLines(PERMISSIONS, tr, (role) => (role === 'editor' ? 'specs.members.role.editor' : null))
    expect(lines.map((l) => [en(l.key), l.value])).toEqual([
      ['Role of the person it ran as', 'Editor'],
      ['Agent jobs', 'Yes'],
      ['Cloud tasks', 'Yes'],
      ['Webhooks', 'No'],
      ['Work item status changes', 'No'],
      ['Pull requests', 'No'],
      ['Cloud task permissions', 'Safe'],
      ['Most a run may cost', '$0.0050'],
      ['Webhook hosts', 'None'],
      ['Knowledge sources', 'github-main'],
    ])
    expect(permissionLines({ ...PERMISSIONS, projectRole: null }, tr, () => null)[0]!.value).toBe('No access')
  })

  test("an agent job's document: its spec on that document, steering on the product page", () => {
    expect(jobDocumentHref(ORG_SLUG, 'NEX', { target: 'design' }, 'dark-mode')).toBe('/o/acme-dev/specs/NEX/s/dark-mode/design')
    expect(jobDocumentHref(ORG_SLUG, 'NEX', { target: null }, 'dark-mode')).toBe('/o/acme-dev/specs/NEX/s/dark-mode')
    expect(jobDocumentHref(ORG_SLUG, 'NEX', { target: 'steering-tech' }, null)).toBe('/o/acme-dev/specs/NEX/product')
    expect(jobDocumentHref(ORG_SLUG, 'NEX', { target: 'design' }, null)).toBeNull()
  })
})

// ── the views ───────────────────────────────────────────────────────────────

describe('beside the name of an automation in the list', () => {
  const chips = (over: Partial<Automation>) => render(<>{automationChips(automation(over), null)}</>)

  test('whether it is on, as a word', () => {
    expect(chips({})).toContain('data-automation-state="active"')
    expect(chips({ enabled: false, state: 'disabled' })).toContain('data-automation-state="disabled"')
    expect(chips({ state: 'paused', pausedReason: 'failing' })).toContain('data-automation-state="paused"')
  })
})

test('while the organisation is paused, the banner shows with a link to the setting', () => {
  const html = render(<PauseBanner pause={{ pausedAt: T0, pausedBy: { userId: BOB, name: 'Bob Admin' } }} orgSlug={ORG_SLUG} />)
  expect(html).toContain('data-automations-paused=""')
  expect(html).toContain('role="status"')
  expect(html).toContain('href="/o/acme-dev/settings/automations"')
  expect(textOf(html)).toContain('paused since')
  expect(render(<PauseBanner pause={null} orgSlug={ORG_SLUG} />)).toBe('')
})

describe('the history read again while somebody looks at it', () => {
  const runs = (from: number, n: number) => Array.from({ length: n }, (_, i) => run({ id: `run-${from - i}` }))
  const ids = (shown: { items: AutomationRun[] }) => shown.items.map((r) => r.id)

  test('a run that somebody else started comes on top, and the older pages that were opened stay', () => {
    const shown = { items: runs(60, 60), nextCursor: null }
    const again = runsReadAgain(shown, { items: runs(61, RUNS_PAGE_SIZE), nextCursor: 'older' })
    expect(ids(again)).toEqual(ids({ items: runs(61, 61) }))
    expect(again.nextCursor).toBeNull()
  })

  test('with one page open it is the page that was read; so it is when too many came to join them', () => {
    const first = { items: runs(61, RUNS_PAGE_SIZE), nextCursor: 'older' }
    expect(runsReadAgain({ items: runs(60, RUNS_PAGE_SIZE), nextCursor: 'old' }, first)).toBe(first)
    expect(runsReadAgain({ items: runs(30, 30), nextCursor: null }, first)).toBe(first)
    expect(runsReadAgain({ items: runs(60, 60), nextCursor: null }, { items: [], nextCursor: null }).items).toEqual([])
  })
})

describe('Take over and the run history', () => {
  const notice = (automation: Automation, canTakeOver: boolean) => render(<TakeOverNotice automation={automation} canTakeOver={canTakeOver} busy={false} onTakeOver={() => undefined} />)

  test('a paused automation is still turned on: Turn on ends the pause', () => {
    expect(isTurnedOn(automation())).toBe(true)
    expect(isTurnedOn(automation({ enabled: false, state: 'disabled' }))).toBe(false)
    expect(isTurnedOn(automation({ state: 'paused', pausedReason: 'failing' }))).toBe(false)
    expect(isTurnedOn({ enabled: true, state: 'org_paused' })).toBe(true)
  })

  test('Take over shows only for the person asked; the others see who is asked', () => {
    const pending = automation({ pendingRunAs: { userId: BOB, name: 'Bob Admin' } })
    expect(notice(pending, true)).toContain('data-automation-take-over=""')
    const other = notice(pending, false)
    expect(other).not.toContain('data-automation-take-over')
    expect(textOf(other)).toContain('Waiting for Bob Admin to press Take over. Until then it runs as Ann Editor.')
  })

  test('a request to press Take over says what its runs do until then: they keep the person, or the limits; only a paused one does not run', () => {
    const asked = (change: Partial<Automation>) => {
      const a = automation({ pendingRunAs: { userId: BOB, name: 'Bob Admin' }, ...change })
      return [textOf(notice(a, true)), textOf(notice(a, false))]
    }
    const [you, other] = asked({ runAs: { userId: ANN, name: 'Ann Editor', acceptedAt: T0 } })
    expect(you).toContain('Until you press Take over, it runs as Ann Editor.')
    expect(other).toContain('Until then it runs as Ann Editor.')
    const [yourLimits, theirLimits] = asked({ runAs: { userId: BOB, name: 'Bob Admin', acceptedAt: T0 } })
    expect(yourLimits).toContain('its runs keep the limits you agreed to.')
    expect(theirLimits).toContain('Until Bob Admin presses Take over, its runs keep the limits they agreed to.')
    for (const change of [{ runAs: null }, { runAs: { userId: ANN, name: 'Ann Editor', acceptedAt: T0 }, state: 'paused' as const, pausedReason: 'run_as_no_access' as const }]) {
      const [youPaused, otherPaused] = asked(change)
      expect(youPaused).toContain('It does not run until you press Take over.')
      expect(otherPaused).toContain('Until then it does not run.')
    }
  })

  test('the history: status, when, who or the trigger, the reason, a link to each run, a filter and more', () => {
    const none = () => undefined
    const html = render(
      <RunHistory
        orgSlug={ORG_SLUG}
        projectKey="NEX"
        runs={[run({ requestedBy: { userId: ANN, name: 'Ann Editor' } }), run({ id: '00000000-0000-4000-8000-00000000b002', status: 'failed', errorCode: 'webhook_unreachable' })]}
        status=""
        hasMore
        busy={false}
        now={NOW}
        onStatus={none}
        onMore={none}
      />,
    )
    const text = textOf(html)
    expect(text).toContain('Run now by Ann Editor')
    expect(text).toContain('By its trigger')
    expect(text).toContain('The endpoint could not be reached in time.')
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/automations/runs/${RUN}"`)
    expect(html).toContain('data-automation-runs-more=""')
    for (const status of ['queued', 'running', 'succeeded', 'failed', 'skipped', 'canceled']) expect(html).toContain(`value="${status}"`)
    expect(html).toMatch(/<label for="[^"]+-filter"/)
  })

  test('the runs before they are read, and when they cannot be read: not "No runs yet"', () => {
    const none = () => undefined
    const history = (more: Partial<Parameters<typeof RunHistory>[0]>) => render(<RunHistory orgSlug={ORG_SLUG} projectKey="NEX" runs={[]} status="" hasMore={false} busy={false} now={NOW} onStatus={none} onMore={none} {...more} />)
    expect(history({})).toContain('data-automation-runs-empty')
    expect(history({ isRead: false })).not.toContain('data-automation-runs-empty')
    const problem = { key: 'specs.project.errors.generic' } as never
    const lost = history({ isRead: false, problem, onRetry: none })
    expect(lost).toContain('data-specs-problem')
    expect(textOf(lost)).toContain('Retry')
    expect(lost).not.toContain('data-automation-runs-empty')
    // those of another state do not stand under the one that could not be read
    const other = history({ isRead: false, problem, onRetry: none, runs: [run({ requestedBy: { userId: ANN, name: 'Ann Editor' } })], status: 'failed', hasMore: true })
    expect(other).not.toMatch(/data-automation-runs-(list|more)/)
  })
})

describe('the editor form', () => {
  const form = (over: Partial<AutomationFormProps> = {}) => {
    const none = () => undefined
    return render(
      <AutomationForm
        draft={{ ...draftOf(null, ANN, 'UTC'), name: 'x' }}
        onChange={none}
        fields={[]}
        canManage
        canSetRisky
        runAsName={null}
        members={[{ userId: ANN, name: 'Ann Editor' }, { userId: BOB, name: 'Bob Admin' }]}
        specs={[{ id: PROJECT, title: 'Dark mode' }]}
        repositories={[{ id: REPO, fullName: 'acme/api' }]}
        busy={false}
        isNew
        onSubmit={none}
        onCancel={none}
        {...over}
      />,
    )
  }
  const ids = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1]!)

  test('AUT-2: it offers the triggers that the one list has for Specs, each once, and none that only a task of Cowork has', () => {
    const html = form()
    const select = /<select[^>]*data-automation-field="triggerType"[\s\S]*?<\/select>/.exec(html)?.[0] ?? /<select id="[^"]*-trigger"[\s\S]*?<\/select>/.exec(html)![0]
    const offered = ids(select, /<option value="([^"]+)"/g)
    expect(offered.toSorted()).toEqual([...triggersOf('specs')].sort())
    expect(offered.toSorted()).toEqual([...AUTOMATION_TRIGGER_TYPES].sort())
    const group = (key: string) => ids(select.split(`<optgroup label="${en(key)}">`)[1]!.split('</optgroup>')[0]!, /<option value="([^"]+)"/g)
    expect(group('specs.automations.editor.triggerGroupTests')).toEqual(['test_case_created', 'test_case_edited', 'test_run_completed', 'bug_reported'])
    expect(group('specs.automations.editor.triggerGroupApprovals')).toEqual(['review_requested', 'phase_approved', 'phase_reopened', 'release_frozen'])
  })

  test('AUT-2: "Only runs in which something failed" is there with its switch, and for an automation that has it already', () => {
    const d = { ...draftOf(null, ANN, 'UTC'), name: 'Red', triggerType: 'test_run_completed' as const }
    const has = (over: Partial<AutomationFormProps>) => textOf(form(over)).includes(en('specs.automations.editor.failedOnly'))
    expect([has({ draft: d }), has({ draft: d, hasFailedOnly: true }), has({ draft: { ...d, failedOnly: true } }), has({ draft: { ...d, triggerType: 'bug_reported' }, hasFailedOnly: true })]).toEqual([false, true, true, false])
  })

  test('a webhook to a host that is not in its list cannot be saved, and the list says which host to add; a body that is not JSON says how it is sent', () => {
    const d = { ...draftOf(null, ANN, 'UTC'), name: 'Ping', actionType: 'webhook' as const, url: 'https://Hooks.example.com/x', bodyTemplate: '{"failed": {{event.fail}}, "run": "{{event.runId}}"}' }
    for (const webhookAllowedHosts of ['', 'example.com\nother.example.com']) {
      expect(bodyOf({ ...d, webhookAllowedHosts })).toEqual({ ok: false, fields: ['webhookAllowedHosts'] })
      expect(textOf(form({ draft: { ...d, webhookAllowedHosts }, fields: ['webhookAllowedHosts'] }))).toContain('Add hooks.example.com, the host of the webhook’s address.')
    }
    expect(bodyOf({ ...d, webhookAllowedHosts: 'HOOKS.example.com' }).ok).toBe(true)
    expect(form({ draft: d })).not.toContain('data-automation-body-no-json')
    expect(textOf(form({ draft: { ...d, bodyTemplate: '{"run": "{{event.runId}}"' } }))).toContain('This is not JSON as it stands, so it is sent as plain text.')
    expect(form({ draft: { ...d, bodyTemplate: ' ' } })).not.toContain('data-automation-body-no-json')
  })

  test('a limit in dollars that stops nothing says so: no price for the model it works with, and no other one is chosen', () => {
    const d: AutomationDraft = { ...draftOf(null, ANN, 'UTC'), name: 'x', actionType: 'agent_prompt', agentInstructions: 'Look.' }
    const says = (draft: Partial<AutomationDraft>, isUnpriced = true) => form({ draft: { ...d, ...draft }, isUnpriced }).includes('data-without-price="amount"')
    expect([says({}), says({ modelWord: 'recommended' }), says({ modelWord: 'strong' }), says({ actionType: 'webhook' }), says({}, false)]).toEqual([true, true, false, false, false])
  })

  test('CWK-7: how hard its work is: kept, sent only when it says something, and first what a skill or an item says', () => {
    const now = (model: string) => ({ model, insteadOf: null })
    const modelWords = { canChoose: true, isSet: true, words: { recommended: now('gpt-5.5'), strong: now('gpt-5.5-pro'), quick: now('gpt-5.5-mini') } }
    const d: AutomationDraft = { ...draftOf(null, ANN, 'UTC'), name: 'x', triggerType: 'work_item_status', statusTo: ['ready'], actionType: 'cloud_task', prompt: 'Build it.', useTriggerWorkItem: false }
    const sent = (draft: AutomationDraft) => { const body = bodyOf(draft); return body.ok ? (body.body.action as { model?: string }).model : body.fields }
    const chosen = (draft: AutomationDraft) => /data-model-word-choice="([^"]*)"/.exec(form({ draft, modelWords }))?.[1]
    // Nothing else says one: Recommended needs no word
    expect([chosen(d), sent(d), sent({ ...d, modelWord: 'recommended' }), sent({ ...d, modelWord: 'quick' })]).toEqual(['recommended', undefined, undefined, 'quick'])
    expect(form({ draft: d, modelWords })).not.toContain('What the work item says')
    // It builds the item: the item says it, until somebody says something else here
    const ofItem = { ...d, useTriggerWorkItem: true }
    expect([chosen(ofItem), sent(ofItem), sent({ ...ofItem, modelWord: 'recommended' })]).toEqual(['', undefined, 'recommended'])
    expect(textOf(form({ draft: ofItem, modelWords }))).toContain('Each run takes the choice that was made at its work item.')
    const prompt: AutomationDraft = { ...d, actionType: 'agent_prompt', agentInstructions: 'Sort it.', agentSkill: 'triage' }
    expect([chosen(prompt), sent(prompt), sent({ ...prompt, modelWord: 'strong' }), sent({ ...prompt, agentSkill: '', modelWord: 'recommended' })]).toEqual(['', undefined, 'strong', undefined])
    expect(textOf(form({ draft: prompt, modelWords }))).toContain('What the skill says')
    // A job of the agent, and a webhook, which has no model
    const job: AutomationDraft = { ...draftOf(null, ANN, 'UTC'), name: 'x', triggerType: 'document_created', jobKind: 'check' }
    expect(sent({ ...job, modelWord: 'strong' })).toBe('strong')
    expect(form({ draft: { ...d, actionType: 'webhook' }, modelWords })).not.toContain('data-automation-field="modelWord"')
    for (const none of [null, { ...modelWords, canChoose: false }]) expect(form({ draft: d, modelWords: none })).not.toContain('data-automation-field="modelWord"')
    // It is read back as it was stored
    expect(draftOf(automation({ action: { type: 'cloud_task', prompt: 'x', useTriggerWorkItem: false, model: 'strong' } }), ANN, 'UTC').modelWord).toBe('strong')
    expect(draftOf(automation({ action: { type: 'cloud_task', prompt: 'x', useTriggerWorkItem: false } }), ANN, 'UTC').modelWord).toBe('')
  })

  test('an address in a secret: the draft keeps its name, a name that is none is refused, and a host must be allowed', () => {
    const d: AutomationDraft = { ...draftOf(null, ANN, 'UTC'), name: 'Channel', triggerType: 'phase_approved', actionType: 'webhook', urlSecret: true, url: ' SLACK_CHANNEL ', webhookAllowedHosts: 'hooks.slack.com' }
    const ok = bodyOf(d)
    expect(ok.ok && ok.body.action).toMatchObject({ type: 'webhook', url: { secretRef: 'SLACK_CHANNEL' } })
    expect(ok.ok && draftOf(automation({ action: ok.body.action as Automation['action'] }), ANN, 'UTC')).toMatchObject({ url: 'SLACK_CHANNEL', urlSecret: true })
    expect(bodyOf({ ...d, webhookAllowedHosts: '' })).toEqual({ ok: false, fields: ['webhookAllowedHosts'] })
    expect(textOf(form({ draft: { ...d, webhookAllowedHosts: '' }, fields: ['webhookAllowedHosts'] }))).toContain(en('specs.automations.editor.hostOfSecret'))
    const address = { ...d, url: 'https://hooks.slack.com/services/T0/B0/x' }
    expect(bodyOf(address)).toEqual({ ok: false, fields: ['url'] })
    expect(textOf(form({ draft: address, fields: ['url'] }))).toContain(en('specs.automations.editor.urlSecretBad'))
    expect(form({ draft: d })).toMatch(/<input[^>]*type="text"[^>]*data-automation-field="url"|data-automation-field="url"[^>]*type="text"/)
  })

  test('a message for Slack or Microsoft Teams: JSON with a sentence and a link, and Slack\'s host once; words somebody wrote stay', () => {
    const open = en('specs.automations.editor.messageOpen')
    const d: AutomationDraft = { ...draftOf(null, ANN, 'UTC'), actionType: 'webhook', webhookAllowedHosts: 'hooks.example.com' }
    const slack = messagePatch(d, 'slack', open)
    expect(JSON.parse(slack.bodyTemplate!)).toEqual({ text: '{{event.text}}\n{{event.link}}' })
    expect(slack.webhookAllowedHosts).toBe('hooks.example.com\nhooks.slack.com')
    expect(messagePatch({ ...d, ...slack }, 'slack', open).webhookAllowedHosts).toBeUndefined()
    const teams = messagePatch(d, 'teams', open)
    expect(JSON.parse(teams.bodyTemplate!)).toMatchObject({ type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', actions: [{ type: 'Action.OpenUrl', title: open, url: '{{event.link}}' }] } }] })
    expect(teams.webhookAllowedHosts).toBeUndefined()
    for (const body of [slack.bodyTemplate!, teams.bodyTemplate!]) expect([bodyTemplateIsJson(body), badBodyPlaceholders(body)]).toEqual([true, []])

    const buttons = (html: string) => ids(html, /<button[^>]*data-automation-message="([^"]+)"/g).length
    const disabled = (html: string) => (html.match(/<button[^>]*disabled=""[^>]*data-automation-message=|<button[^>]*data-automation-message="[^"]*"[^>]*disabled=""/g) ?? []).length
    for (const bodyTemplate of ['', slack.bodyTemplate!, teams.bodyTemplate!]) expect([buttons(form({ draft: { ...d, bodyTemplate } })), disabled(form({ draft: { ...d, bodyTemplate } }))]).toEqual([2, 0])
    const own = form({ draft: { ...d, bodyTemplate: '{"mine":1}' } })
    expect([disabled(own), textOf(own).includes(en('specs.automations.editor.messageTaken'))]).toEqual([2, true])
  })

  test('an approval trigger sends the phases it was given, and none of the kinds another trigger had', () => {
    const d: AutomationDraft = { ...draftOf(null, ANN, 'UTC'), name: 'x', actionType: 'webhook', url: 'https://hooks.example.com/x', webhookAllowedHosts: 'hooks.example.com', triggerType: 'phase_approved', kinds: ['product', 'tasks', 'requirements'] }
    const sent = (over: Partial<AutomationDraft>) => { const b = bodyOf({ ...d, ...over }); return b.ok && b.body.trigger }
    expect(sent({})).toEqual({ type: 'phase_approved', phases: ['requirements', 'tasks'] })
    expect(sent({ kinds: ['product'] })).toEqual({ type: 'phase_approved' })
    expect(sent({ triggerType: 'release_frozen' })).toEqual({ type: 'release_frozen' })
    const html = form({ draft: d })
    expect(html).toContain(`<optgroup label="${en('specs.automations.editor.triggerGroupApprovals')}">`)
    // each type once: in its group, not in the list before it too
    for (const type of ['phase_approved', 'release_frozen', 'bug_reported', 'schedule']) expect([type, html.split(`<option value="${type}"`).length - 1]).toEqual([type, 1])
    expect(draftOf(automation({ trigger: { type: 'phase_reopened', phases: ['design'] } }), ANN, 'UTC')).toMatchObject({ triggerType: 'phase_reopened', kinds: ['design'] })
  })

  test('the person it runs as is named also when they are not among the project\'s members', () => {
    const d = { ...draftOf(null, 'someone-else', 'UTC'), name: 'x' }
    expect(textOf(form({ draft: d, runAsName: 'Jon Admin' }))).toContain('Jon Admin')
    expect(textOf(form({ draft: d }))).toContain('The person it runs as now')
  })

  test.each(['schedule', 'once', 'code_push', 'document_created', 'document_edited', 'work_item_created', 'work_item_labeled', 'work_item_status', 'knowledge_file_added', 'knowledge_file_changed', 'feedback_created', 'test_case_created', 'test_case_edited', 'test_run_completed', 'bug_reported', 'review_requested', 'phase_approved', 'phase_reopened', 'release_frozen'] as const)(
    'every control of a %s trigger has a label',
    (triggerType) => {
      for (const actionType of ['agent_job', 'agent_prompt', 'cloud_task', 'webhook'] as const) {
        const html = form({ draft: { ...draftOf(null, ANN, 'UTC'), triggerType, actionType, headers: [{ name: 'Authorization', value: 'HOOK_TOKEN', secret: true }] } })
        const labelled = new Set(ids(html, /<label[^>]*for="([^"]+)"/g))
        const controls = ids(html, /<(?:input|select|textarea)[^>]*\sid="([^"]+)"/g)
        expect(controls.length).toBeGreaterThan(3)
        for (const id of controls) expect([id, labelled.has(id)]).toEqual([id, true])
        // the permission modes are radios inside their label
        expect(html.match(/<input type="radio"/g)?.length).toBe(html.match(/<label[^>]*><input type="radio"/g)?.length)
      }
    },
  )

  test('RPO-14: a code push offers the release branches with those the releases of its repository name; not with the switch off, unless the automation has them', () => {
    const draft = { ...draftOf(null, ANN, 'UTC'), triggerType: 'code_push' as const, repositoryId: REPO }
    const releases = [
      { repositoryId: PROJECT, gitRepositoryId: REPO, branch: 'release/5', releases: ['Version 5'], gone: false, watched: true },
      { repositoryId: PROJECT, gitRepositoryId: REPO, branch: 'release/4', releases: ['Version 4'], gone: true, watched: true },
      { repositoryId: PROJECT, gitRepositoryId: SPEC, branch: 'release/other', releases: ['Version 5'], gone: false, watched: false },
    ]
    const offered = form({ draft, releaseBranches: releases })
    expect(offered).toContain('data-automation-field="releaseBranches"')
    expect(offered).not.toContain('data-automation-field="releasePatterns"')
    const on = form({ draft: { ...draft, releaseBranches: true }, releaseBranches: releases, fields: ['releasePatterns'] })
    expect(ids(on, /data-automation-release-branch="([^"]+)"/g)).toEqual(['release/5', 'release/4'])
    expect(textOf(on)).toContain('release/5 (Version 5)')
    expect(textOf(on)).toContain('release/4 (Version 4; the branch was deleted)')
    // nothing chosen, a name that no branch has, and a name in another writing, which is fine
    expect(textOf(form({ draft: { ...draft, releaseBranches: true, ofReleases: false, releasePatterns: '' }, releaseBranches: releases, fields: ['releasePatterns'] }))).toContain('Tick the branches that the releases name, or write at least one name or pattern here.')
    expect(textOf(form({ draft: { ...draft, releaseBranches: true, releasePatterns: '发布/**\nrelease 5' }, releaseBranches: releases, fields: ['releasePatterns'] }))).toContain('“release 5” is no name of a branch and no pattern.')
    expect(bodyOf({ ...draft, name: 'Drift', releaseBranches: true, releasePatterns: '发布/**', branches: '主干' })).not.toMatchObject({ fields: expect.arrayContaining(['releasePatterns']) })
    expect(on).not.toContain('data-automation-release-host')
    // no release names a branch yet; hosts that only tell of every push through a webhook say so
    expect(textOf(form({ draft: { ...draft, releaseBranches: true }, releaseBranches: [] }))).toContain('No release names a branch of this repository yet.')
    for (const provider of ['gitlab', 'azure_devops'] as const) {
      expect(form({ draft: { ...draft, releaseBranches: true }, releaseBranches: [], repositories: [{ id: REPO, fullName: 'acme/api', provider }] })).toContain('data-automation-release-host')
    }
    // the kill switch
    expect(form({ draft })).not.toContain('data-automation-field="releaseBranches"')
    expect(form({ draft: { ...draft, releaseBranches: true } })).toContain('data-automation-field="releasePatterns"')
    // a second trigger's fields carry its number
    const second = form({ draft: { ...draft, moreTriggers: [{ ...draft, releaseBranches: true }] }, releaseBranches: releases })
    expect(second).toContain('data-automation-field="triggers.1.releasePatterns"')
    // every box and field has a label
    const labelled = new Set(ids(on, /<label[^>]*for="([^"]+)"/g))
    for (const id of ids(on, /<(?:input|select|textarea)[^>]*\sid="([^"]+)"/g)) expect([id, labelled.has(id)]).toEqual([id, true])
  })

  test('a problem is tied to its field with aria-describedby', () => {
    const html = form({ fields: ['cron'] })
    const id = /id="([^"]+)"[^>]*data-automation-field="cron"/.exec(html)?.[1] ?? /data-automation-field="cron"[^>]*id="([^"]+)"/.exec(html)?.[1]
    expect(id).toBeDefined()
    expect(html).toMatch(new RegExp(`aria-describedby="[^"]*${id}-error`))
    expect(textOf(html)).toContain('is no schedule that works.')
  })

  test('an Editor sees the risky settings but cannot change them, and cannot pick a webhook', () => {
    const html = form({ canSetRisky: false })
    expect(textOf(html)).toContain('Only owners and admins can choose a webhook.')
    expect(html).toMatch(/<option value="webhook" disabled=""/)
    expect(html).toMatch(/<input type="radio"[^>]*disabled=""[^>]*value="allow-all"/)
    expect(html).not.toMatch(/<input type="radio"[^>]*disabled=""[^>]*value="safe"/)
  })

  test("TST-6: the Tests triggers are in a group of their own, after the others; a case edit asks for its quiet minutes, in a case's words", () => {
    const html = form({ draft: { ...draftOf(null, ANN, 'UTC'), triggerType: 'test_case_edited', quietMinutes: '10' } })
    const group = /<optgroup label="Tests">(.*?)<\/optgroup>/.exec(html)
    expect(group).not.toBeNull()
    expect([...group![1]!.matchAll(/value="([a-z_]+)"/g)].map((m) => m[1])).toEqual(['test_case_created', 'test_case_edited', 'test_run_completed', 'bug_reported'])
    const before = html.slice(0, html.indexOf('<optgroup'))
    expect(before).toContain('value="feedback_created"')
    expect(before).not.toContain('value="bug_reported"')
    expect(html).toContain('data-automation-field="quietMinutes"')
    expect(textOf(html)).toContain(en('specs.automations.editor.quietMinutesHintCase'))
    expect(textOf(html)).not.toContain(en('specs.automations.editor.quietMinutesHint'))
    expect(form({ draft: { ...draftOf(null, ANN, 'UTC'), triggerType: 'bug_reported' } })).not.toContain('data-automation-field="quietMinutes"')
  })

  test('what is wrong with a field is said: it is empty, its trigger is, or the host is one of a private network', () => {
    const webhook = { ...draftOf(null, ANN, 'UTC'), actionType: 'webhook' as const, name: 'Pager', url: 'https://localhost/x', webhookAllowedHosts: 'localhost' }
    expect(webhookLocalName(webhook)).toBe('localhost')
    expect([webhookLocalName({ ...webhook, url: 'https://hooks.acme.test/x' }), webhookLocalName({ ...webhook, url: 'https://[2001:db8::1]/x' }), webhookLocalName({ ...webhook, url: '' })]).toEqual([null, null, null])
    expect(textOf(form({ draft: webhook, fields: ['webhookAllowedHosts'] }))).toContain(en('specs.automations.editor.urlPrivate').replace('{{host}}', 'localhost'))
    // nobody is asked to put it into the list first
    expect(textOf(form({ draft: { ...webhook, webhookAllowedHosts: '' }, fields: ['webhookAllowedHosts'] }))).toContain(en('specs.automations.editor.urlPrivate').replace('{{host}}', 'localhost'))
    expect(textOf(form({ draft: { ...webhook, url: 'https://8.8.8.8/x', webhookAllowedHosts: '' }, fields: ['webhookAllowedHosts'] }))).toContain(en('specs.automations.editor.hostMissing').replace('{{host}}', '8.8.8.8'))
    const blank = { ...webhook, name: '  ', moreTriggers: [{ ...newTriggerDraft(webhook, 'UTC'), triggerType: 'schedule' as const, cron: '' }] }
    expect((['name', 'url', 'triggers.1.cron', 'triggers.1.timezone'] as const).map((f) => isEmptyField(blank, f))).toEqual([true, false, true, false])
    expect(textOf(form({ draft: blank, fields: ['name'] }))).toContain(en('specs.automations.editor.empty'))
    expect(textOf(form({ draft: { ...blank, triggerType: 'once', runAt: '2020-01-01T10:00' }, fields: ['runAt'] }))).toContain(en('specs.automations.editor.runAtPast'))
    // a number out of its range: the range is said
    for (const [field, range] of [['maxRunsPerDay', 'from 1 to 288'], ['quietMinutes', 'from 5 to 240'], ['maxCostUsdPerRun', 'at most 1,000']] as const) expect(textOf(form({ draft: { ...blank, triggerType: 'document_edited', [field]: '99999' }, fields: [field] }))).toContain(range)
    const task = { ...blank, triggerType: 'document_edited' as const, actionType: 'cloud_task' as const, maxCostUsdPerRun: '2', maxCostUsdPerMonth: '1' }
    expect(textOf(form({ draft: { ...task, maxCostUsdPerRun: '2,50' }, fields: ['maxCostUsdPerMonth'] }))).toContain('from 2.5, which one run may cost, up to 100,000')
    // the amount of a run cannot be read itself: it is no limit to name
    expect(textOf(form({ draft: { ...task, maxCostUsdPerRun: 'two' }, fields: ['maxCostUsdPerMonth'] }))).toContain('Write an amount above 0, at most 100,000.')
    expect(textOf(form({ draft: { ...task, maxCostUsdPerRun: ' 1,500 ' }, fields: ['maxCostUsdPerRun'] }))).toContain('“1,500” can be read in two ways. Write 1500 or 1,5.')
    expect(textOf(form({ draft: task, fields: ['maxCostUsdPerMonth'] }))).toContain('from 2, which one run may cost, up to 100,000')
    expect(form({ draft: webhook })).not.toContain('data-automation-field="maxCostUsdPerMonth"')
    // something is written there: it is named
    expect(textOf(form({ draft: { ...blank, timezone: 'Mars' }, fields: ['timezone'] }))).toContain('“Mars” is no time zone that Nexgile knows.')
    expect(textOf(form({ draft: { ...blank, actionType: 'webhook', url: 'http://hooks.example.com' }, fields: ['url'] }))).toContain(en('specs.automations.editor.urlBad'))
  })

  test("TST-6: an agent job on a Tests trigger asks for its spec and document (none is the trigger's); a problem shows under each", () => {
    const tests = { ...draftOf(null, ANN, 'UTC'), triggerType: 'bug_reported' as const }
    const html = form({ draft: tests, fields: ['jobSpecId', 'target'] })
    const text = textOf(html)
    expect(text).toContain(en('specs.automations.editor.jobSpecChoose'))
    expect(text).toContain(en('specs.automations.editor.jobSpecHint'))
    expect(text).toContain(en('specs.automations.editor.targetChoose'))
    expect(text).not.toContain(en('specs.automations.editor.jobSpecTrigger'))
    expect(text).not.toContain(en('specs.automations.editor.targetTrigger'))
    expect(html).toMatch(/<select[^>]*aria-invalid="true"[^>]*data-automation-field="jobSpecId"/)
    expect(html).toMatch(/<select[^>]*aria-invalid="true"[^>]*data-automation-field="target"/)
    expect(text.split(en('specs.automations.editor.empty')).length - 1).toBe(2)
    // only Refine takes an instruction
    expect(html).toContain('data-automation-field="instruction"')
    expect(form({ draft: { ...tests, jobKind: 'check_against_code' } })).not.toContain('data-automation-field="instruction"')
    // another trigger keeps "the trigger's" spec and document, with no hint
    const other = textOf(form({ draft: { ...draftOf(null, ANN, 'UTC'), triggerType: 'document_edited' } }))
    expect(other).toContain(en('specs.automations.editor.jobSpecTrigger'))
    expect(other).toContain(en('specs.automations.editor.targetTrigger'))
    expect(other).not.toContain(en('specs.automations.editor.jobSpecHint'))
  })

  test('a reader sees the form read-only, with no Save', () => {
    const html = form({ canManage: false })
    expect(html).toContain('data-automation-read-only=""')
    expect(html).not.toContain('data-automation-save')
  })

  test("a secret header's value is never typed: the field asks for the secret's name", () => {
    const html = form({ draft: { ...draftOf(null, ANN, 'UTC'), actionType: 'webhook', headers: [{ name: 'Authorization', value: 'HOOK_TOKEN', secret: true }] } })
    expect(textOf(html)).toContain('Secret name')
    expect(html).toMatch(/autoComplete="off" value="HOOK_TOKEN"/)
  })
})

describe('the run detail', () => {
  const NO_WORK: RunWork = { job: null, specSlug: null, cloudRun: null }
  const detail = (r: AutomationRun, a: Automation = automation(), work: RunWork = NO_WORK) =>
    render(<RunDetailView orgSlug={ORG_SLUG} projectKey="NEX" run={r} automation={a} orgPause={null} work={work} />)

  test('what started it, its times, cost and what it was allowed', () => {
    const html = detail(run({ status: 'succeeded', costUsd: 0.42, effectivePermissions: PERMISSIONS, agentJobId: RUN, chainDepth: 1 }), automation(), { job: { id: RUN, status: 'succeeded', target: 'design' }, specSlug: 'dark-mode', cloudRun: null })
    const text = textOf(html)
    expect(text).toContain('Its schedule, due')
    expect(text).toContain('Fired by work of another automation (1 deep).')
    expect(text).toContain('took 1m 05s')
    expect(text).toContain('$0.42')
    expect(text).toContain('What this run was allowed')
    expect(text).toContain('Role of the person it ran as Editor')
    // no price of the model: what it cost is not known, and not nothing; a run that failed before the model was asked cost nothing
    const costOf = (r: Partial<AutomationRun>) => /data-run-field="cost"[^>]*>.*?<dd[^>]*>(.*?)<\/dd>/s.exec(detail(run(r)))?.[1]?.replace(/<[^>]*>/g, '')
    expect(costOf({ status: 'succeeded', costUsd: 0 })).toBe('Not known')
    expect(costOf({ status: 'failed', costUsd: 0 })).toBe('$0.00')
    expect(costOf({ status: 'running', costUsd: null })).toBe('—')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/s/dark-mode/design"')
  })

  test('what it changed is in the history of its days, where it can be taken back; a run that did not begin, or only sent a webhook, changed nothing there', () => {
    const link = (r: Partial<AutomationRun>, a?: Automation) => /href="([^"]*)" [^>]*data-run-history-link/.exec(detail(run(r), a))?.[1]?.replaceAll('&amp;', '&') ?? null
    const times = { startedAt: '2026-12-28T12:00:00.000Z', finishedAt: '2026-12-29T12:00:00.000Z' }
    expect(link({ ...times, status: 'succeeded' })).toBe('/o/acme-dev/specs/NEX/history?by=automation&since=2026-12-28&until=2026-12-29')
    expect(link({ ...times, finishedAt: null, status: 'running' })).toBe('/o/acme-dev/specs/NEX/history?by=automation&since=2026-12-28&until=2026-12-28')
    expect(link({ startedAt: null, finishedAt: null, status: 'queued' })).toBeNull()
    expect(link({ ...times, status: 'succeeded' }, automation({ action: { type: 'webhook', url: 'https://hooks.example.com/x' } as Automation['action'] }))).toBeNull()
  })

  test('with several triggers, the push that started it names its repository, never the id of it', () => {
    const triggers: Automation['triggers'] = [{ type: 'code_push', repositoryId: REPO, branches: ['main'] }, { type: 'bug_reported' }]
    const of = (repositories?: ReadonlyMap<string, string>) =>
      render(<RunDetailView orgSlug={ORG_SLUG} projectKey="NEX" run={run({ triggerSummary: { type: 'code_push', commit: 'c'.repeat(40), triggerIndex: 0 } })} automation={automation({ trigger: triggers[0]!, triggers })} orgPause={null} work={NO_WORK} repositories={repositories} />)
    expect(textOf(of(new Map([[REPO, 'acme/api']])))).toContain('Trigger 1: A push to main in acme/api')
    // not read yet, or no longer connected
    expect(textOf(of())).toContain('Trigger 1: A push to main in a repository')
    expect(of()).not.toContain(REPO)
  })

  test("a cloud task links its thread and work item; a webhook shows the endpoint's answer, never its address", () => {
    const cloud = detail(run({ threadRef: { cloudRunId: RUN } }), automation({ action: { type: 'cloud_task', prompt: 'p', useTriggerWorkItem: true } }), {
      job: null,
      specSlug: null,
      cloudRun: { id: RUN, status: 'finished', itemKey: 'NEX-12', threadId: 'th1', workspaceId: '00000000-0000-4000-8000-0000000000d1', workspaceName: 'Specs workspace', mayOpen: true, runnerProjectId: null },
    })
    expect(cloud).toContain('data-run-thread-link=""')
    expect(cloud).toContain('href="/o/acme-dev/specs/NEX/items/NEX-12"')
    expect(cloud).not.toContain('data-run-field="cloud-report"')
    // what its agent reported, as text
    const failed = detail(run({ status: 'failed', errorCode: 'thread_failed', threadRef: { cloudRunId: RUN } }), automation({ action: { type: 'cloud_task', prompt: 'p', useTriggerWorkItem: false } }), {
      job: null,
      specSlug: null,
      cloudRun: { id: RUN, status: 'failed', itemKey: null, threadId: 'th1', workspaceId: '00000000-0000-4000-8000-0000000000d1', workspaceName: 'Specs workspace', mayOpen: true, runnerProjectId: null, errorMessage: 'The folder src/<b>pause</b> does not exist.' },
    })
    expect(textOf(failed)).toContain('The thread failed.')
    expect(failed).toContain('data-run-field="cloud-report"')
    expect(failed).toContain('The folder src/&lt;b&gt;pause&lt;/b&gt; does not exist.')
    // the answer of a finished one is Markdown, drawn as in the chat
    const answered = detail(run({ threadRef: { cloudRunId: RUN } }), automation({ action: { type: 'cloud_task', prompt: 'p', useTriggerWorkItem: false } }), {
      job: null,
      specSlug: null,
      cloudRun: { id: RUN, status: 'finished', itemKey: null, threadId: 'th1', workspaceId: '00000000-0000-4000-8000-0000000000d1', workspaceName: 'Specs workspace', mayOpen: true, runnerProjectId: null, errorMessage: '**Routes** of <b>the API</b>\n\n| Path | Line |\n|---|---|\n| `/lookup` | 16 |' },
    })
    expect(textOf(answered)).toContain('Routes of <b>the API</b>')
    expect(answered).toContain('<td')
    expect(textOf(answered)).not.toMatch(/[|`]|\*\*/)
    const hook = detail(run({ status: 'failed', errorCode: 'webhook_rejected', webhookStatus: 403 }), automation({ action: { type: 'webhook', url: 'https://hooks.example.com/secret-path?token=abc', method: 'POST', headers: {}, bodyTemplate: '{}' } }))
    expect(textOf(hook)).toContain('The endpoint answered 403.')
    expect(textOf(hook)).toContain('The endpoint refused the webhook (403).')
    expect(hook).not.toContain('secret-path')
    expect(hook).not.toContain('token=abc')
  })

  test('says that a webhook waits to be sent again, and not only that the run is going', () => {
    const hook = automation({ action: { type: 'webhook', url: 'https://hooks.example.com/x', method: 'POST', headers: {}, bodyTemplate: '{}' } })
    const again = 'It is sent again after 5 minutes, then after 30 and 60 more.'
    const at = (ms: number) => new Date(Date.now() - ms).toISOString()
    const waits = textOf(detail(run({ status: 'running', startedAt: at(120_000), finishedAt: null, webhookStatus: 503 }), hook))
    expect(waits).toContain('The endpoint answered 503.')
    expect(waits).toContain(again)
    // no answer at all
    expect(textOf(detail(run({ status: 'running', startedAt: at(120_000), finishedAt: null }), hook))).toContain(again)
    // the first tries are still going, or it is over
    expect(textOf(detail(run({ status: 'running', startedAt: at(5_000), finishedAt: null }), hook))).not.toContain(again)
    expect(textOf(detail(run({ status: 'failed', errorCode: 'webhook_unreachable' }), hook))).not.toContain(again)
  })

  test('TST-6: a bug reported names the bug and links its page', () => {
    const html = detail(run({ triggerSummary: { type: 'bug_reported', bugId: RUN, bug: 'BUG-3', bugNumber: 3 } }), automation({ trigger: { type: 'bug_reported' } }))
    expect(textOf(html)).toContain('BUG-3 was reported Open BUG-3')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/bugs/3"')
    expect(html).toContain('data-run-tests-link=""')
  })

  test('a run never checked was allowed nothing; a job that cannot be read is not known', () => {
    const html = detail(run({ status: 'skipped', skippedReason: 'org_paused', agentJobId: RUN }))
    expect(textOf(html)).toContain('This run was not checked, so it was allowed nothing.')
    expect(textOf(html)).toContain('Agent job Not known')
  })
})

describe('Pause all, in organisation settings', () => {
  const view = (over: Partial<OrgAutomationsViewProps> = {}) => {
    const none = () => undefined
    return render(<OrgAutomationsView pause={null} canPause confirming={false} busy={false} canceled={null} problem={null} onAskPause={none} onPause={none} onCancel={none} onResume={none} {...over} />)
  }

  test('Owners and Admins pause (asked once more), then resume; others read the state', () => {
    expect(view()).toContain('data-org-automations-pause=""')
    expect(textOf(view())).toContain("Your organisation's automations run.")
    const asking = view({ confirming: true })
    expect(asking).toContain('data-org-automations-pause-confirm=""')
    expect(textOf(asking)).toContain('canceled within a minute')
    const paused = view({ pause: { pausedAt: T0, pausedBy: { userId: BOB, name: 'Bob Admin' } }, canceled: 2 })
    expect(paused).toContain('data-org-automations-resume=""')
    expect(textOf(paused)).toContain('2 runs that were queued or running were canceled.')
    expect(textOf(view({ pause: { pausedAt: T0, pausedBy: null }, canceled: 1 }))).toContain('1 run that was queued or running was canceled.')
    const reader = view({ canPause: false })
    expect(reader).not.toContain('data-org-automations-pause')
    expect(textOf(reader)).toContain('Owners and admins pause and resume')
  })

  test('the page is registered for every member, after Knowledge', () => {
    const def = orgSettingsRegistry.page('automations')
    expect(def?.titleKey).toBe('specs.automations.org.title')
    expect(en('specs.automations.org.title')).toBe('Automations')
  })
})
