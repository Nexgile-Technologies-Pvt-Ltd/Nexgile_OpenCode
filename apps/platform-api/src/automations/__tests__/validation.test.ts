/**
 * SAG-04 step 13's input limits: the shapes of packages/platform-client/src/automations.ts and the bodies of
 * specs-automations.ts, which the routes answer with 400 `validation_failed` naming the field. The checks that need the
 * database (a repository of the project, the cost cap, the number of automations) are in automations.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import {
  AUTOMATION_LIMITS,
  AUTOMATION_PHASES,
  AutomationAction,
  AutomationRestrictions,
  AutomationTrigger,
  badBodyPlaceholders,
  buildsLabeledItems,
  CreateAutomationBody,
  DEFAULT_AUTOMATION_RESTRICTIONS,
  jobFieldsMissing,
  labelWords,
  riskySettings,
  riskyWidenings,
  narrowestRestrictions,
  SPEC_PHASES,
  UpdateAutomationBody,
  webhookHost,
  webhookHostNotAllowed,
  webhookHostUnnamed,
  type AutomationTriggerType,
} from '@nexgile/platform-client'
import type { z } from 'zod'

const ID = '0190a1b2-0000-7000-8000-000000000001'

/** The paths zod names for a refused value, each once (`[]` when it passes). */
function problems(schema: z.ZodType, value: unknown): string[] {
  const r = schema.safeParse(value)
  return r.success ? [] : [...new Set(r.error.issues.map((i) => i.path.join('.')))]
}

const hook = (over: Record<string, unknown> = {}) => ({ type: 'webhook', url: 'https://hooks.example.com/a', ...over })
const create = (over: Record<string, unknown> = {}) => ({ name: 'Morning ping', trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' }, action: hook(), ...over })

describe('triggers', () => {
  test('every trigger type with its fields; unknown types and extra keys are refused', () => {
    const fine = [
      { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' },
      { type: 'once', runAt: '2026-12-05T09:00:00+05:30' },
      { type: 'code_push', repositoryId: ID, branches: ['main', 'release/*'] },
      { type: 'document_created', kinds: ['requirements', 'design'] },
      { type: 'document_edited', quietMinutes: 30 },
      { type: 'work_item_created', specId: ID, labels: ['bug'] },
      { type: 'work_item_status', from: ['in_progress'], to: ['in_review', 'done'] },
      { type: 'knowledge_file_added' },
      { type: 'knowledge_file_changed' },
      { type: 'feedback_created', themeId: ID },
      { type: 'test_case_created' },
      { type: 'test_case_edited', quietMinutes: 30 },
      { type: 'test_run_completed' },
      { type: 'bug_reported' },
      { type: 'review_requested' },
      { type: 'phase_approved', phases: ['requirements', 'design'] },
      { type: 'phase_reopened', phases: ['tasks'] },
      { type: 'release_frozen' },
    ]
    for (const t of fine) expect(problems(AutomationTrigger, t)).toEqual([])
    expect(problems(AutomationTrigger, { type: 'every_tuesday' })).toEqual(['type'])
    expect(problems(AutomationTrigger, { type: 'knowledge_file_added', extra: 1 })).toEqual([''])
  })

  test('TST-6: the Tests triggers take no filters; a case edit has the quiet minutes of a document edit', () => {
    for (const type of ['test_case_created', 'test_run_completed', 'bug_reported']) {
      expect(problems(AutomationTrigger, { type, kinds: ['requirements'] })).toEqual([''])
      expect(problems(AutomationTrigger, { type, quietMinutes: 10 })).toEqual([''])
    }
    expect(AutomationTrigger.parse({ type: 'test_case_edited' })).toEqual({ type: 'test_case_edited', quietMinutes: AUTOMATION_LIMITS.defaultQuietMinutes })
    expect(problems(AutomationTrigger, { type: 'test_case_edited', quietMinutes: AUTOMATION_LIMITS.quietMinutesMin })).toEqual([])
    expect(problems(AutomationTrigger, { type: 'test_case_edited', quietMinutes: AUTOMATION_LIMITS.quietMinutesMax })).toEqual([])
    expect(problems(AutomationTrigger, { type: 'test_case_edited', quietMinutes: AUTOMATION_LIMITS.quietMinutesMin - 1 })).toEqual(['quietMinutes'])
    expect(problems(AutomationTrigger, { type: 'test_case_edited', quietMinutes: AUTOMATION_LIMITS.quietMinutesMax + 1 })).toEqual(['quietMinutes'])
    expect(problems(AutomationTrigger, { type: 'test_case_edited', quietMinutes: 7.5 })).toEqual(['quietMinutes'])
    expect(problems(AutomationTrigger, { type: 'test_case_edited', kinds: ['requirements'] })).toEqual([''])
  })

  test('the approval triggers name phases, never another kind of document; a release takes no filter', () => {
    expect([...AUTOMATION_PHASES]).toEqual([...SPEC_PHASES])
    for (const type of ['review_requested', 'phase_approved', 'phase_reopened']) {
      expect(problems(AutomationTrigger, { type, phases: ['bugfix'] })).toEqual([])
      expect(problems(AutomationTrigger, { type, phases: ['product'] })).toEqual(['phases.0'])
      expect(problems(AutomationTrigger, { type, phases: [] })).toEqual(['phases'])
      expect(problems(AutomationTrigger, { type, kinds: ['design'] })).toEqual([''])
    }
    expect(problems(AutomationTrigger, { type: 'release_frozen', phases: ['design'] })).toEqual([''])
  })

  test('an agent job on an approval works on its document: no spec or kind of document is asked for; a release names none', () => {
    const refine = AutomationAction.parse({ type: 'agent_job', kind: 'refine' })
    const on = (...types: AutomationTriggerType[]) => jobFieldsMissing(types.map((type) => ({ type })), refine)
    expect([on('review_requested'), on('phase_approved', 'phase_reopened'), on('phase_approved', 'release_frozen')]).toEqual([[], [], ['specId', 'target']])
  })

  test('a cron of 6 fields or 4, or on two lines', () => {
    expect(problems(AutomationTrigger, { type: 'schedule', cron: '0 0 9 * * 1-5', timezone: 'UTC' })).toEqual(['cron'])
    expect(problems(AutomationTrigger, { type: 'schedule', cron: '0 9 * *', timezone: 'UTC' })).toEqual(['cron'])
    expect(problems(AutomationTrigger, { type: 'schedule', cron: '0 9 * *\n*', timezone: 'UTC' })).toContain('cron')
  })

  test('a timezone that is not a name; a once time without an offset is still a time (UTC needs Z)', () => {
    expect(problems(AutomationTrigger, { type: 'schedule', cron: '0 9 * * *', timezone: '+05:30' })).toEqual(['timezone'])
    expect(problems(AutomationTrigger, { type: 'schedule', cron: '0 9 * * *', timezone: 'Asia/Kolkata; drop' })).toEqual(['timezone'])
    expect(problems(AutomationTrigger, { type: 'once', runAt: 'tomorrow' })).toEqual(['runAt'])
    expect(problems(AutomationTrigger, { type: 'once', runAt: '2026-12-05T09:00:00Z' })).toEqual([])
  })

  test('branches: at most 20, at most 100 characters, no refs/heads/ and no ..; empty is the default branch', () => {
    const branches = (b: string[]) => problems(AutomationTrigger, { type: 'code_push', repositoryId: ID, branches: b })
    expect(AutomationTrigger.parse({ type: 'code_push', repositoryId: ID })).toEqual({ type: 'code_push', repositoryId: ID, branches: [] })
    expect(branches(Array.from({ length: 20 }, (_, i) => `b${i}`))).toEqual([])
    expect(branches(Array.from({ length: 21 }, (_, i) => `b${i}`))).toEqual(['branches'])
    expect(branches(['x'.repeat(100)])).toEqual([])
    expect(branches(['x'.repeat(101)])).toEqual(['branches.0'])
    expect(branches(['refs/heads/main'])).toEqual(['branches.0'])
    expect(branches(['../etc'])).toEqual(['branches.0'])
    expect(branches(['main branch'])).toEqual(['branches.0'])
  })

  test('SYNC-1.1: linkedFilesOnly is a yes or no of a code push trigger only; absent is off', () => {
    expect(AutomationTrigger.parse({ type: 'code_push', repositoryId: ID, linkedFilesOnly: true })).toEqual({ type: 'code_push', repositoryId: ID, branches: [], linkedFilesOnly: true })
    expect(AutomationTrigger.parse({ type: 'code_push', repositoryId: ID, linkedFilesOnly: false })).toEqual({ type: 'code_push', repositoryId: ID, branches: [], linkedFilesOnly: false })
    expect(problems(AutomationTrigger, { type: 'code_push', repositoryId: ID, linkedFilesOnly: 'yes' })).toEqual(['linkedFilesOnly'])
    expect(problems(AutomationTrigger, { type: 'code_push', repositoryId: ID, linkedFilesOnly: null })).toEqual(['linkedFilesOnly'])
    expect(problems(AutomationTrigger, { type: 'schedule', cron: '0 9 * * *', timezone: 'UTC', linkedFilesOnly: true }).length).toBeGreaterThan(0)
  })

  test('the quiet period of a document edit: 5 to 240 minutes, 10 by default', () => {
    expect(AutomationTrigger.parse({ type: 'document_edited' })).toEqual({ type: 'document_edited', quietMinutes: 10 })
    expect(problems(AutomationTrigger, { type: 'document_edited', quietMinutes: 4 })).toEqual(['quietMinutes'])
    expect(problems(AutomationTrigger, { type: 'document_edited', quietMinutes: 241 })).toEqual(['quietMinutes'])
    expect(problems(AutomationTrigger, { type: 'document_created', kinds: [] })).toEqual(['kinds'])
    expect(problems(AutomationTrigger, { type: 'document_created', kinds: ['novel'] })).toEqual(['kinds.0'])
  })

  test('work item status: `to` is needed, statuses are the work item statuses', () => {
    expect(problems(AutomationTrigger, { type: 'work_item_status' })).toEqual(['to'])
    expect(problems(AutomationTrigger, { type: 'work_item_status', to: ['shipped'] })).toEqual(['to.0'])
    expect(problems(AutomationTrigger, { type: 'work_item_created', labels: Array.from({ length: 21 }, (_, i) => `l${i}`) })).toEqual(['labels'])
  })
})

describe('CWK-6: a label is added', () => {
  const OK = { type: 'work_item_labeled', labels: ['build it'] }
  test('needs a label; a spec, a phase and kinds of item narrow it; nothing else is taken', () => {
    expect(AutomationTrigger.parse(OK) as unknown).toEqual(OK)
    expect(AutomationTrigger.parse({ ...OK, specId: ID, phaseId: ID, itemTypes: ['bug', 'chore'] })).toMatchObject({ itemTypes: ['bug', 'chore'] })
    for (const bad of [{ labels: undefined }, { labels: [] }, { labels: ['x'.repeat(65)] }, { labels: Array.from({ length: 21 }, (_, i) => `l${i}`) }, { itemTypes: [] }, { itemTypes: ['epic'] }, { phaseId: 'Phase 1' }, { from: ['todo'] }]) {
      expect([bad, AutomationTrigger.safeParse({ ...OK, ...bad }).success]).toEqual([bad, false])
    }
  })
  test('who may start it: roles that may edit, people once each, and never nobody', () => {
    const by = (startedBy: unknown) => AutomationTrigger.safeParse({ ...OK, startedBy })
    expect(by({ roles: ['owner'] }).data).toMatchObject({ startedBy: { roles: ['owner'], people: [] } })
    expect(by({ roles: [], people: [ID] }).success).toBe(true)
    for (const bad of [{ roles: [] }, { roles: [], people: [] }, { roles: ['viewer'] }, { roles: ['owner', 'owner'] }, { roles: [], people: [ID, ID] }, { people: [ID] }, { roles: ['owner'], everybody: true }, { roles: [], people: Array.from({ length: 51 }, (_, i) => `0190a1b2-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`) }]) {
      expect([bad, by(bad).success]).toEqual([bad, false])
    }
  })
  test('the limits of a day, items at once, the hours; also over midnight', () => {
    const r = (over: Record<string, unknown>) => AutomationRestrictions.safeParse(over)
    expect(r({}).data).not.toHaveProperty('hours')
    expect(r({ maxCostUsdPerDay: 25, maxAtOnce: 1, hours: { from: '22:00', to: '06:00', timezone: 'Europe/London' } }).success).toBe(true)
    for (const bad of [{ maxCostUsdPerDay: 0 }, { maxCostUsdPerDay: 100_001 }, { maxAtOnce: 0 }, { maxAtOnce: 1.5 }, { maxAtOnce: 21 }, { hours: { from: '8:00', to: '18:00', timezone: 'UTC' } }, { hours: { from: '08:00', to: '24:00', timezone: 'UTC' } }, { hours: { from: '08:00', to: '08:00', timezone: 'UTC' } }, { hours: { from: '08:00', to: '18:00' } }]) {
      expect([bad, r(bad).success]).toEqual([bad, false])
    }
  })
  test('a label is the same in another spelling; only a cloud task on the item itself builds it', () => {
    expect(labelWords('  Build   IT ')).toBe(labelWords('build it'))
    // Jira has no label with a space in it
    for (const same of ['build-it', 'BUILD_IT']) expect(labelWords(same)).toBe(labelWords('build it'))
    expect(labelWords('buildit')).not.toBe(labelWords('build it'))
    const a = (type: string, action: { type: string; useTriggerWorkItem?: boolean }) => buildsLabeledItems({ triggers: [{ type: 'schedule' }, { type }], action })
    expect(a('work_item_labeled', { type: 'cloud_task', useTriggerWorkItem: true })).toBe(true)
    expect(a('work_item_labeled', { type: 'cloud_task', useTriggerWorkItem: false })).toBe(false)
    expect(a('work_item_labeled', { type: 'agent_prompt' })).toBe(false)
    expect(a('work_item_created', { type: 'cloud_task', useTriggerWorkItem: true })).toBe(false)
  })
})

describe('actions', () => {
  test('a webhook: https only, no user name or password, POST or PUT', () => {
    expect(AutomationAction.parse(hook())).toEqual({ type: 'webhook', url: 'https://hooks.example.com/a', method: 'POST', headers: {}, bodyTemplate: '' })
    expect(problems(AutomationAction, hook({ url: 'http://hooks.example.com/a' }))).toEqual(['url'])
    expect(problems(AutomationAction, hook({ url: 'https://user:pw@hooks.example.com/a' }))).toEqual(['url'])
    expect(problems(AutomationAction, hook({ url: 'ftp://hooks.example.com' }))).toEqual(['url'])
    expect(problems(AutomationAction, hook({ url: 'not a url' }))).toEqual(['url'])
    expect(problems(AutomationAction, hook({ method: 'GET' }))).toEqual(['method'])
  })

  test('headers: at most 20, values one line, secrets by reference, no reserved name, no name twice', () => {
    const headers = (h: Record<string, unknown>) => problems(AutomationAction, hook({ headers: h }))
    expect(headers({ 'X-Team': 'specs', Authorization: { secretRef: 'HOOK_TOKEN' } })).toEqual([])
    expect(headers(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`X-H${i}`, 'v'])))).toEqual([])
    expect(headers(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`X-H${i}`, 'v'])))).toEqual(['headers'])
    expect(headers({ 'X-Team': 'a\r\nInjected: 1' })).toEqual(['headers.X-Team'])
    expect(headers({ 'X-Team': 'v'.repeat(AUTOMATION_LIMITS.headerValueChars + 1) })).toEqual(['headers.X-Team'])
    expect(headers({ Host: 'evil.example.com' })).toEqual(['headers'])
    expect(headers({ 'X-Nexgile-Run': 'forged' })).toEqual(['headers'])
    expect(headers({ 'X-Team': 'a', 'x-team': 'b' })).toEqual(['headers'])
    expect(headers({ 'Bad Header': 'v' })).toEqual(['headers.Bad Header'])
    expect(headers({ Authorization: { secretRef: '../etc/passwd' } })).toEqual(['headers.Authorization.secretRef'])
    expect(headers({ Authorization: { secretRef: 'OK', value: 'leak' } })).toEqual(['headers.Authorization'])
  })

  test('a body template: at most 16 KB, {{event.<name>}} placeholders only', () => {
    expect(problems(AutomationAction, hook({ bodyTemplate: `{"spec":"{{event.projectId}}"}` }))).toEqual([])
    expect(problems(AutomationAction, hook({ bodyTemplate: 'x'.repeat(16 * 1024) }))).toEqual([])
    expect(problems(AutomationAction, hook({ bodyTemplate: 'x'.repeat(16 * 1024 + 1) }))).toContain('bodyTemplate')
    // multi-byte characters count as their UTF-8 bytes
    expect(problems(AutomationAction, hook({ bodyTemplate: 'é'.repeat(8 * 1024 + 1) }))).toEqual(['bodyTemplate'])
    expect(problems(AutomationAction, hook({ bodyTemplate: '{{secrets.TOKEN}}' }))).toEqual(['bodyTemplate'])
    expect(badBodyPlaceholders('{{ event.a }} {{event}} {{event.b.c}} {{env.HOME}}')).toEqual(['{{event}}', '{{event.b.c}}', '{{env.HOME}}'])
  })

  test('an agent job kind is a short name (whether it may be automated is the server: 422 invalid_action)', () => {
    expect(problems(AutomationAction, { type: 'agent_job', kind: 'refine', instruction: 'Tighten the acceptance criteria.' })).toEqual([])
    expect(problems(AutomationAction, { type: 'agent_job', kind: 'Refine Now' })).toEqual(['kind'])
    expect(problems(AutomationAction, { type: 'agent_job', kind: 'refine', instruction: 'x'.repeat(4001) })).toEqual(['instruction'])
    expect(problems(AutomationAction, { type: 'agent_job', kind: 'refine', instruction: 'bell\u0007' })).toEqual(['instruction'])
  })

  test('a cloud task needs a prompt of 1 to 4,000 characters (emoji count once)', () => {
    expect(problems(AutomationAction, { type: 'cloud_task', prompt: '' })).toEqual(['prompt'])
    expect(problems(AutomationAction, { type: 'cloud_task', prompt: '🙂'.repeat(4000) })).toEqual([])
    expect(problems(AutomationAction, { type: 'cloud_task', prompt: '🙂'.repeat(4001) })).toEqual(['prompt'])
  })

  test('webhookHost is the lower-case host name', () => {
    expect(webhookHost('https://Hooks.Example.COM:8443/a?b=c')).toBe('hooks.example.com')
  })

  test('an address may be in a secret, by its name alone; then a host must be allowed, whichever it is', () => {
    const secret = AutomationAction.parse(hook({ url: { secretRef: 'SLACK_CHANNEL' } }))
    expect(problems(AutomationAction, hook({ url: { secretRef: 'no name' } }))).not.toEqual([])
    expect(problems(AutomationAction, hook({ url: { secretRef: 'A', host: 'x' } }))).not.toEqual([])
    expect([webhookHostUnnamed(secret, { webhookAllowedHosts: [] }), webhookHostUnnamed(secret, { webhookAllowedHosts: ['hooks.slack.com'] })]).toEqual([true, false])
    const open = AutomationAction.parse(hook())
    expect([webhookHostUnnamed(open, { webhookAllowedHosts: [] }), webhookHostNotAllowed(open, { webhookAllowedHosts: [] }), webhookHostNotAllowed(secret, { webhookAllowedHosts: [] })]).toEqual([false, 'hooks.example.com', null])
    expect(riskySettings(secret, DEFAULT_AUTOMATION_RESTRICTIONS)).toEqual(['webhook_action'])
  })
})

describe('restrictions', () => {
  test('the defaults: 1 dollar, 24 runs a day, Explore mode, nothing risky', () => {
    expect(DEFAULT_AUTOMATION_RESTRICTIONS).toEqual({
      maxCostUsdPerRun: 1,
      maxRunsPerDay: 24,
      cloudTaskPermissionMode: 'safe',
      mayChangeWorkItemStatus: false,
      mayOpenPullRequests: false,
      webhookAllowedHosts: [],
      allowedSourceSlugs: [],
    })
    expect(riskySettings({ type: 'agent_job' }, DEFAULT_AUTOMATION_RESTRICTIONS)).toEqual([])
  })

  test('runs a day 1 to 288; cost above 0; hosts exact, lower case, at most 20, not twice', () => {
    const r = (over: Record<string, unknown>) => problems(AutomationRestrictions, over)
    expect([r({ maxRunsPerDay: 0 }), r({ maxRunsPerDay: 288 }), r({ maxRunsPerDay: 289 }), r({ maxRunsPerDay: 1.5 })]).toEqual([['maxRunsPerDay'], [], ['maxRunsPerDay'], ['maxRunsPerDay']])
    expect([r({ maxCostUsdPerRun: 0 }), r({ maxCostUsdPerRun: 0.01 }), r({ maxCostUsdPerRun: -1 })]).toEqual([['maxCostUsdPerRun'], [], ['maxCostUsdPerRun']])
    expect(r({ webhookAllowedHosts: Array.from({ length: 20 }, (_, i) => `h${i}.example.com`) })).toEqual([])
    expect(r({ webhookAllowedHosts: Array.from({ length: 21 }, (_, i) => `h${i}.example.com`) })).toEqual(['webhookAllowedHosts'])
    expect(r({ webhookAllowedHosts: ['Hooks.Example.com'] })).toEqual(['webhookAllowedHosts.0'])
    expect(r({ webhookAllowedHosts: ['https://hooks.example.com'] })).toEqual(['webhookAllowedHosts.0'])
    expect(r({ webhookAllowedHosts: ['hooks.example.com:443'] })).toEqual(['webhookAllowedHosts.0'])
    expect(r({ webhookAllowedHosts: ['localhost'] })).toEqual(['webhookAllowedHosts.0'])
    expect(r({ webhookAllowedHosts: ['a.example.com', 'a.example.com'] })).toEqual(['webhookAllowedHosts'])
    expect(r({ cloudTaskPermissionMode: 'yolo' })).toEqual(['cloudTaskPermissionMode'])
    expect(r({ allowedSourceSlugs: ['GitHub'] })).toEqual(['allowedSourceSlugs.0'])
  })

  test('riskyWidenings and narrowestRestrictions: a wider mode, a permission, a new host or source', () => {
    const base = AutomationRestrictions.parse({ cloudTaskPermissionMode: 'ask', webhookAllowedHosts: ['a.example.com'] })
    const next = AutomationRestrictions.parse({ cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true, webhookAllowedHosts: ['b.example.com'], allowedSourceSlugs: ['github'], maxRunsPerDay: 3 })
    expect(riskyWidenings(base, next)).toEqual(['cloudTaskPermissionMode', 'mayOpenPullRequests', 'allowedSourceSlugs', 'webhookAllowedHosts'])
    expect(riskyWidenings(next, base)).toEqual(['webhookAllowedHosts'])
    expect(narrowestRestrictions(base, next)).toEqual({ ...DEFAULT_AUTOMATION_RESTRICTIONS, cloudTaskPermissionMode: 'ask', maxRunsPerDay: 3 })
  })
})

describe('bodies', () => {
  test('create: a name of 1 to 120 characters on one line, trimmed; restrictions default; on by default', () => {
    const parsed = CreateAutomationBody.parse(create({ name: '  Morning ping  ' }))
    expect([parsed.name, parsed.enabled, parsed.restrictions]).toEqual(['Morning ping', true, DEFAULT_AUTOMATION_RESTRICTIONS])
    expect(problems(CreateAutomationBody, create({ name: '   ' }))).toEqual(['name'])
    expect(problems(CreateAutomationBody, create({ name: 'n'.repeat(120) }))).toEqual([])
    expect(problems(CreateAutomationBody, create({ name: 'n'.repeat(121) }))).toEqual(['name'])
    expect(problems(CreateAutomationBody, create({ name: 'two\nlines' }))).toEqual(['name'])
    expect(problems(CreateAutomationBody, create({ runAsUserId: 'alice' }))).toEqual(['runAsUserId'])
    expect(problems(CreateAutomationBody, create({ orgId: ID }))).toEqual([''])
  })

  test('update: at least one change besides expectedUpdatedAt; the time is a UTC timestamp', () => {
    expect(problems(UpdateAutomationBody, {})).toEqual([''])
    expect(problems(UpdateAutomationBody, { expectedUpdatedAt: '2026-12-04T10:00:00.000Z' })).toEqual([''])
    expect(problems(UpdateAutomationBody, { name: 'New', expectedUpdatedAt: '2026-12-04T10:00:00.000Z' })).toEqual([])
    expect(problems(UpdateAutomationBody, { name: 'New', expectedUpdatedAt: 'yesterday' })).toEqual(['expectedUpdatedAt'])
    expect(problems(UpdateAutomationBody, { enabled: false })).toEqual([''])
  })
})
