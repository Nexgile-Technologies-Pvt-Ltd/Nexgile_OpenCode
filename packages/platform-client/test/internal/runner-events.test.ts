/**
 * The runner events registry (PLT-15 step 2, RUN-05 step 5): the envelope, a sample of each type, and what the
 * platform answers for an event it cannot take.
 */
import { describe, expect, test } from 'bun:test'
import {
  AI_CONNECTION_ERROR_WARNING,
  RUNNER_EVENT_DATA_MAX_BYTES,
  RUNNER_EVENT_TYPES,
  RunnerEventsBody,
  RunnerEventsRequest,
  RunnerEventsResponse,
  THREAD_NOTICE_EVENT_TYPES,
  TRUST_FILES_CHANGED_MAX_FILES,
  isRunnerEventType,
  knownOfRunnerEvent,
  runnerEventRejection,
} from '../../src/internal/index.ts'

const sha = 'a'.repeat(40)
const SAMPLES: Record<keyof typeof RUNNER_EVENT_TYPES, Record<string, unknown>> = {
  'repository.trusted': { repository: 'acme/app', path: '/data/workspace/acme/app', commitSha: sha },
  'repository.untrusted': { repository: 'acme/app', path: '/data/workspace/acme/app', reason: 'taken_back' },
  'repository.trust_files_changed': { repository: 'acme/app', path: '/data/workspace/acme/app', commitSha: sha, files: ['.nexgile/hooks/pre.json'], fileCount: 1, truncated: false },
  'thread.finished': { messages: 12, toolCalls: 4, durationMs: 81_000 },
  'thread.needs_you': { reason: 'permission' },
  'thread.failed': { errorCode: 'provider_error', durationMs: 2_000 },
  'thread.turn_finished': { toolCalls: 1, durationMs: 9_000 },
  'thread.coordinator_posted': {},
  'thread.reminder': { dueAt: '2026-11-30T08:00:00.000Z' },
  'thread.wait_over': {},
  'thread.resume_limit': { resumes: 3, limit: 3 },
  'session.turn_finished': { model: 'deepseek-chat', toolCalls: 2, durationMs: 4_200 },
  'session.deleted': {},
  'task.finished': { taskId: 'task_01', outcome: 'succeeded', durationMs: 60_000 },
  'usage.ai_tokens': { model: 'deepseek-chat', connectionKind: 'byok', inputTokens: 1200, outputTokens: 300, cacheReadTokens: 800, cacheCreationTokens: 0, costUsd: 0.0012 },
  'runner.warning': { code: 'disk_low' },
  'llm_connection.saved': { slug: 'pi-api-key', providerType: 'pi', authType: 'api_key', host: 'api.deepseek.com' },
  'llm_connection.deleted': { slug: 'anthropic-api', providerType: 'anthropic', authType: 'api_key' },
  'browser_secret.set': { testAccount: 'staging-admin' },
  'browser_secret.deleted': { testAccount: 'staging.admin_2' },
  'browser_project_file.approved': { repository: 'acme/app', path: '.nexgile/browser.json', contentHash: 'a'.repeat(64) },
  'browser_project_file.revoked': { path: 'web/.nexgile/browser.json', contentHash: '0'.repeat(64) },
  'setup.taken': { kinds: 'command 4, hook 1' },
  'setup.keys_saved': {},
  'setup.commands_allowed': {},
  'work_item_thread.changed': {
    runId: '0b7f0d1e-6c4e-4c63-9d1a-2f5d1c8b9a10', threadId: 'thr_abc123', state: 'finished',
    pr: { url: 'https://github.com/acme/app/pull/7', number: 7, state: 'open' }, branch: 'nexgile/thread-abcd1234/nex-3-fix-login',
    summary: 'Fixed the login page and opened PR #7.', spentUsd: 0.4213, at: '2026-12-02T12:00:00.000Z',
  },
  'outside_thread.changed': {
    outsideId: '01a2273d-97a2-7000-9e62-918f72541c99', projectId: 'proj_abc123', projectSlug: 'app', threadId: 'thr_abc123', state: 'needs_you',
    question: { needs: 'question', text: 'Should an empty cart answer 200?', choices: ['Yes', 'No'] }, report: 'The test is red since Monday.',
    pr: { url: 'https://github.com/acme/app/pull/7', number: 7, state: 'draft', checks: 'pending' }, branch: 'nexgile/thread-abcd1234/cart',
    plan: [{ text: 'See why it is red', state: 'done' }, { text: 'Repair the cart', state: 'now' }, { text: 'Test both', state: 'waits' }], spentUsd: 0.4213, at: '2026-12-02T12:00:00.000Z',
  },
  'work_item_thread.steps': {
    runId: '0b7f0d1e-6c4e-4c63-9d1a-2f5d1c8b9a10', threadId: 'thr_abc123', round: 1,
    steps: [
      { step: 'plan', state: 'done', startedAt: '2026-12-02T12:00:00.000Z', endedAt: '2026-12-02T12:04:00.000Z', seconds: 240, summary: 'The page needs a form.', numbers: { readers: 2, filesRead: 38 }, costUsd: 0.4 },
      { step: 'build', state: 'running', startedAt: '2026-12-02T12:04:00.000Z', activeSince: '2026-12-02T12:04:00.000Z', seconds: 0, costUsd: 0.0213 },
    ],
    spentUsd: 0.4213, plan: '1. A form\n2. A mail', at: '2026-12-02T12:05:00.000Z',
  },
  'work_item_thread.tried': {
    runId: '0b7f0d1e-6c4e-4c63-9d1a-2f5d1c8b9a10', threadId: 'thr_abc123', round: 1, time: 2, state: 'tried', kind: 'web',
    lines: [{ line: 1, text: 'The basket is the same on two devices', result: 'holds', sentence: 'Three mugs were in it on both.', second: 14 }],
    extras: [{ what: 'Paid twice', result: 'does_not_hold', sentence: 'Two orders came.' }],
    phone: true, refused: ['fonts.example.test'], recordingSeconds: 90, at: '2026-12-02T12:09:00.000Z',
  },
  'session.committed': { repositoryId: '0b7f0d1e-6c4e-4c63-9d1a-2f5d1c8b9a10', as: 'bot', why: 'schedule', commits: [{ sha: 'c'.repeat(40), at: '2026-12-31T12:09:00.000Z' }] },
  'task_start.changed': {
    startId: '0b7f0d1e-6c4e-4c63-9d1a-2f5d1c8b9a10', taskId: 'a1b2c3', threadId: 'thr_abc123', projectId: 'prj_1', sessionId: '261230-calm-river', state: 'finished',
    nothingNew: true, spentUsd: 0.0421, at: '2026-12-30T12:09:00.000Z',
  },
  'task_event.seen': { taskId: 'a1b2c3', kind: 'pr_opened', key: 'pr_opened:12', mark: 'pr_opened:github.com/acme/shop#12', title: 'Fix the total', fields: { author: 'mia-acme', number: '12', text: 'It was wrong.' } },
  'task_limits.reached': { taskId: 'a1b2c3', kind: 'skipped', why: 'skipped', by: 'hour', count: 47, until: '2026-12-31T15:00:00.000Z' },
  'workstream_goal.changed': { projectId: 'proj_ab12', goalId: 'goal_ab12cd34ef56', change: 'set', measure: 'command', target: 60, weeklyUsd: 20 },
  'workstream_goal.number': { projectId: 'proj_ab12', goalId: 'goal_ab12cd34ef56', version: 2, now: { workstream: 'Less returns', slug: 'less-returns', way: 'over', target: 95, until: '2027-03-31', unit: '%', isPaused: false, numbers: [{ id: 'paid-on-time', days: 7, isMain: true }] } },
  'look_back.changed': { change: 'taken', target: 'folder', sessionId: '260101-quick-harbor' },
  'workstream.news': {
    projectId: 'proj_ab12',
    news: { kind: 'thread', thread: { threadId: 'thr_abc123', title: 'Cache the packages', state: 'finished', report: 'Two minutes less.', startedAt: '2026-12-30T12:09:00.000Z', since: '2026-12-30T12:40:00.000Z', worksFor: 'usr_1', spentUsd: 0.4, at: '2026-12-30T12:40:00.000Z' } },
  },
  'task_limits.changed': { taskId: 'a1b2c3', change: 'raised', limits: { runUsd: 2, perHour: 12, perDay: 40, monthUsd: 90, atOnce: 2, offAfter: 100, whenFull: 'skip' } },
  'containers.used': { can: true, seconds: 600, memoryBytes: 734_003_200, diskBytes: 3_328_599_654, packages: 2, packagesBytes: 48_234_496 },
  'containers.changed': { change: 'packages_added', packages: ['libvips42', 'postgresql-client'], count: 2 },
  'side_service.changed': { service: 'postgres', change: 'on', version: '16' },
  'message_rule.hit': { ruleId: '01890a5d-ac96-774b-bcce-b302099a8057', ruleName: 'Personal data', kind: 'iban', count: 2, outcome: 'hidden', place: 'command', excerpt: 'pay to [bank account 1 kfzqt] today', of: '01890a5d-ac96-774b-bcce-b302099a8058' },
  'work.refused': { by: 'rules', what: 'network', host: 'evil.example.test', typed: true },
}

const event = (type: string, data: unknown, extra: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  type,
  at: '2026-11-29T12:00:00.000Z',
  data,
  ...extra,
})

describe('RUNNER_EVENT_TYPES', () => {
  test('a sample of each type is accepted, and the registry has exactly the sampled types', () => {
    expect(Object.keys(RUNNER_EVENT_TYPES).sort()).toEqual(Object.keys(SAMPLES).sort())
    for (const [type, data] of Object.entries(SAMPLES)) {
      expect(isRunnerEventType(type)).toBe(true)
      expect(runnerEventRejection(event(type, data, { userId: 'usr_1' }))).toBeNull()
    }
  })

  test('repository.trusted without a commit (an empty repository) or a path is accepted; a short or upper-case sha is not', () => {
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app' }))).toBeNull()
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app', commitSha: 'b'.repeat(64) }))).toBeNull()
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app', commitSha: 'abc123' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app', commitSha: 'A'.repeat(40) }))).toBe('invalid_data')
  })

  test('repository.untrusted takes only the two reasons', () => {
    expect(runnerEventRejection(event('repository.untrusted', { repository: 'acme/app', reason: 'record_mismatch' }))).toBeNull()
    expect(runnerEventRejection(event('repository.untrusted', { repository: 'acme/app', reason: 'other' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.untrusted', { repository: 'acme/app' }))).toBe('invalid_data')
  })

  test('data is strict: an unknown field or a path over 200 characters is invalid_data', () => {
    expect(runnerEventRejection(event('repository.trusted', { ...SAMPLES['repository.trusted'], command: 'rm -rf /' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app', path: `/${'p'.repeat(200)}` }))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.trusted', { repository: '' }))).toBe('invalid_data')
  })

  test('RUN-08: each engine notice kind is sent as a registered thread type; the thread rides in the envelope', () => {
    expect(Object.keys(THREAD_NOTICE_EVENT_TYPES).sort()).toEqual(['coordinator', 'error', 'finished', 'needs_you', 'reminder', 'turn'])
    for (const type of Object.values(THREAD_NOTICE_EVENT_TYPES)) {
      expect(isRunnerEventType(type)).toBe(true)
      // What the runner sends: the thread and its title in the envelope, counts and codes (or nothing) in data
      expect(runnerEventRejection(event(type, {}, { threadId: 'thr_1', sessionId: 'ses_1', title: 'Fix login' }))).toBeNull()
      expect(runnerEventRejection(event(type, {}, { threadId: 'thr_1', projectSlug: 'shop-demo' }))).toBeNull()
      expect(runnerEventRejection(event(type, {}, { threadId: 'thr_1', projectSlug: '../other' }))).toBe('invalid_data')
    }
    // The envelope's title is the thread's title, at most 200 characters
    expect(runnerEventRejection(event('thread.finished', {}, { title: 't'.repeat(201) }))).toBe('invalid_data')
    expect(runnerEventRejection(event('thread.resume_limit', { resumes: 3, limit: 3 }, { threadId: 'thr_1', title: 'Fix login' }))).toBeNull()
    expect(runnerEventRejection(event('thread.resume_limit', { resumes: 3, limit: 3, windowHours: 24 }))).toBe('invalid_data')
  })

  test('trust_files_changed holds at most the listed number of files', () => {
    const files = Array.from({ length: TRUST_FILES_CHANGED_MAX_FILES + 1 }, (_, i) => `.nexgile/agents/a${i}.md`)
    const data = { repository: 'acme/app', files, fileCount: files.length, truncated: false }
    expect(runnerEventRejection(event('repository.trust_files_changed', data))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.trust_files_changed', { ...data, files: files.slice(0, TRUST_FILES_CHANGED_MAX_FILES), truncated: true }))).toBeNull()
  })

  test('the platform answers unknown_type, too_large and invalid_data for events it cannot take', () => {
    expect(runnerEventRejection(event('repository.renamed', {}))).toBe('unknown_type')
    // Over 8 KiB of data is too large even before its schema is read
    const big = { repository: 'acme/app', files: ['x'.repeat(RUNNER_EVENT_DATA_MAX_BYTES)], fileCount: 1, truncated: false }
    expect(runnerEventRejection(event('repository.trust_files_changed', big))).toBe('too_large')
    expect(runnerEventRejection({ ...event('repository.trusted', SAMPLES['repository.trusted']), id: 'not-a-uuid' })).toBe('invalid_data')
    expect(runnerEventRejection({ ...event('repository.trusted', SAMPLES['repository.trusted']), at: 'yesterday' })).toBe('invalid_data')
    expect(runnerEventRejection({ ...event('repository.trusted', SAMPLES['repository.trusted']), extra: 1 })).toBe('invalid_data')
    expect(runnerEventRejection(null)).toBe('invalid_data')
    // `toString` is no event type (the registry is checked by own key)
    expect(runnerEventRejection(event('toString', {}))).toBe('unknown_type')
  })

  test('every type refuses a field its schema does not list (content never rides along)', () => {
    for (const [type, data] of Object.entries(SAMPLES)) {
      expect(runnerEventRejection(event(type, { ...data, content: 'the whole prompt' }))).toBe('invalid_data')
    }
  })

  test('a field of a later release is left out of an event, wherever it stands, and what else is wrong with one is not put right by it', () => {
    for (const [type, data] of Object.entries(SAMPLES)) {
      const plain = event(type, data)
      const sent = { ...plain, data: { ...data, ofALaterRelease: { secret: 'words' } }, andThis: 1 }
      const { event: known, leftOut } = knownOfRunnerEvent(sent)
      expect([type, known, leftOut]).toEqual([type, plain, ['andThis', 'data.ofALaterRelease']])
      expect([type, runnerEventRejection(known)]).toEqual([type, null])
      // what was sent stays as it is
      expect(runnerEventRejection(sent)).toBe('invalid_data')
      expect(knownOfRunnerEvent(known)).toEqual({ event: plain, leftOut: [] })
    }
    // inside of a part, and in the part of a kind
    const thread = SAMPLES['outside_thread.changed']
    expect(knownOfRunnerEvent(event('outside_thread.changed', { ...thread, pr: { ...(thread.pr as object), reviewers: 3 } })).leftOut).toEqual(['data.pr.reviewers'])
    const news = { projectId: 'prj_1', news: { kind: 'goal', id: 'g1', what: 'reached', title: 'Faster builds', by: 'somebody' } }
    expect(knownOfRunnerEvent(event('workstream.news', news)).leftOut).toEqual(['data.news.by'])

    // its organisation or workspace is no field of a later release; a wrong value is wrong with or without one; a type that nobody knows is not looked into
    for (const wrong of [
      { ...event('thread.finished', {}), workspaceId: 'w1' }, { ...event('thread.finished', {}), orgId: 'o1', more: 1 },
      event('repository.trusted', { ...SAMPLES['repository.trusted'], commitSha: 'abc', more: 1 }), event('repository.renamed', { more: 1 }), null, 'text',
    ]) {
      expect(knownOfRunnerEvent(wrong)).toEqual({ event: wrong, leftOut: [] })
      expect(runnerEventRejection(wrong)).not.toBeNull()
    }
  })

  test('RUN-18: a test account is its key name only, a project file its path and content hash', () => {
    // A value, a key with a slash or over 100 characters, the file's content: refused
    expect(runnerEventRejection(event('browser_secret.set', { testAccount: 'staging-admin', value: 'hunter2' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('browser_secret.set', { testAccount: 'staging/admin' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('browser_secret.set', { testAccount: 'k'.repeat(101) }))).toBe('invalid_data')
    expect(runnerEventRejection(event('browser_secret.deleted', { testAccount: 'k'.repeat(100) }))).toBeNull()
    expect(runnerEventRejection(event('browser_secret.deleted', {}))).toBe('invalid_data')
    const file = SAMPLES['browser_project_file.approved']
    expect(runnerEventRejection(event('browser_project_file.approved', { ...file, content: '{"environments":{}}' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('browser_project_file.approved', { ...file, contentHash: 'A'.repeat(64) }))).toBe('invalid_data')
    expect(runnerEventRejection(event('browser_project_file.approved', { ...file, contentHash: 'a'.repeat(40) }))).toBe('invalid_data')
    expect(runnerEventRejection(event('browser_project_file.revoked', { contentHash: 'a'.repeat(64) }))).toBeNull()
    expect(runnerEventRejection(event('browser_project_file.revoked', { path: '.nexgile/browser.json' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('browser_project_file.revoked', { path: 'p'.repeat(201), contentHash: 'a'.repeat(64) }))).toBe('invalid_data')
  })

  test('HND-02: work_item_thread.changed takes a state, the PR, the branch, a summary of at most 4,000 characters and a stop code', () => {
    const base = { runId: 'run_1', threadId: 'thr_1', state: 'working', spentUsd: 0, at: '2026-12-02T12:00:00.000Z' }
    expect(runnerEventRejection(event('work_item_thread.changed', base))).toBeNull()
    expect(runnerEventRejection(event('work_item_thread.changed', { ...base, state: 'stopped', stopReason: 'cost_limit' }))).toBeNull()
    expect(runnerEventRejection(event('work_item_thread.changed', { ...base, state: 'sleeping' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('work_item_thread.changed', { ...base, summary: 's'.repeat(4_001) }))).toBe('invalid_data')
    expect(runnerEventRejection(event('work_item_thread.changed', { ...base, stopReason: 'Stopped at its budget' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('work_item_thread.changed', { ...base, spentUsd: -1 }))).toBe('invalid_data')
    expect(runnerEventRejection(event('work_item_thread.changed', { ...base, budgetUsd: 10 }))).toBeNull()
    expect(runnerEventRejection(event('work_item_thread.changed', { ...base, budgetUsd: 0 }))).toBe('invalid_data')
    expect(runnerEventRejection(event('work_item_thread.changed', { ...base, pr: { url: 'not a url', number: 7, state: 'open' } }))).toBe('invalid_data')
    expect(runnerEventRejection(event('work_item_thread.changed', { ...base, task: 'the whole task' }))).toBe('invalid_data')
    const { runId: _r, ...noRun } = base
    expect(runnerEventRejection(event('work_item_thread.changed', noRun))).toBe('invalid_data')
  })

  test('DOR-1: outside_thread.changed says what a thread asks and reported, never what it was told', () => {
    const base = { outsideId: 'out_1', projectId: 'p_1', projectSlug: 'app', threadId: 'thr_1', state: 'working', spentUsd: 0, at: '2026-12-02T12:00:00.000Z' }
    const rejection = (o: object) => runnerEventRejection(event('outside_thread.changed', { ...base, ...o }))
    const question = { needs: 'question', text: 'Which?', choices: ['A', 'B'] }
    for (const good of [{}, { state: 'stopped', stopReason: 'cost_limit' }, { state: 'needs_you', question }, { question: { ...question, choices: [] } }, { report: 'r'.repeat(4_000) }, { budgetUsd: 10 }, { plan: [] }, { plan: [{ text: 'Look', state: 'now' }] }, { state: 'finished', changedNothing: true }]) expect(rejection(good)).toBeNull()
    const { outsideId: _o, ...noId } = base
    expect(runnerEventRejection(event('outside_thread.changed', noId))).toBe('invalid_data')
    for (const bad of [
      { state: 'sleeping' }, { spentUsd: -1 }, { budgetUsd: 0 }, { report: 'r'.repeat(4_001) }, { stopReason: 'It was stopped' }, { task: 'the whole task' }, { text: 'a message' },
      { question: { ...question, needs: 'money' } }, { question: { ...question, text: 'q'.repeat(1_001) } }, { question: { ...question, choices: ['A', 'B', 'C', 'D', 'E'] } }, { question: { ...question, answer: 'A' } },
      { pr: { url: 'https://github.com/acme/app/pull/7', number: 7, state: 'open' } }, { pr: { url: 'no url', number: 7, state: 'open', checks: 'none' } }, { projectSlug: '' },
      { changedNothing: false }, { plan: [{ text: '', state: 'now' }] }, { plan: [{ text: 'Look', state: 'soon' }] }, { plan: [{ text: 'x'.repeat(201), state: 'now' }] }, { plan: Array.from({ length: 21 }, () => ({ text: 'Look', state: 'now' })) },
    ]) expect(rejection(bad)).toBe('invalid_data')
    // four bytes a character: the runner cuts it before it sends it
    expect(rejection({ report: '😀'.repeat(2_000), question: { ...question, text: '😀'.repeat(500) } })).toBe('too_large')
  })

  test('CWK-2: work_item_thread.steps takes the steps of a round with counts, a sentence each and the plan', () => {
    const step = { step: 'build', state: 'running', seconds: 3, costUsd: 0.1 }
    const base = { runId: 'run_1', threadId: 'thr_1', round: 1, steps: [step], spentUsd: 0.1, at: '2026-12-02T12:00:00.000Z' }
    const rejection = (o: object) => runnerEventRejection(event('work_item_thread.steps', { ...base, ...o }))
    expect(rejection({})).toBeNull()
    expect(rejection({ round: 20, steps: [{ ...step, state: 'failed', reason: 'tests_failed', numbers: { passed: 1, failed: 1, total: 2 } }], plan: 'p'.repeat(3_500) })).toBeNull()
    for (const bad of [
      { round: 0 }, { round: 21 }, { steps: [] }, { steps: Array.from({ length: 7 }, () => step) }, { plan: 'p'.repeat(3_501) }, { plan: '' }, { spentUsd: -1 }, { task: 'the whole task' },
      { steps: [{ ...step, step: 'deploy' }] }, { steps: [{ ...step, state: 'perfect' }] }, { steps: [{ ...step, reason: 'lunch' }] }, { steps: [{ ...step, numbers: { files: 1.5 } }] },
      { steps: [{ ...step, numbers: { output: 'text' } }] }, { steps: [{ ...step, summary: 's'.repeat(301) }] }, { steps: [{ ...step, costUsd: undefined }] },
    ]) expect([bad, rejection(bad)]).toEqual([bad, 'invalid_data'])
  })

  test('CWK-3: work_item_thread.steps takes what the checks left for the person, and none of the change', () => {
    const line = { weight: 'stops', criterion: 2, place: 'src/basket.ts:41', text: 'It is emptied too early.' }
    const left = { at: '2026-12-02T12:00:00.000Z', lines: [line] }
    const rejection = (o: object | null) =>
      runnerEventRejection(event('work_item_thread.steps', { runId: 'run_1', threadId: 'thr_1', round: 1, steps: [{ step: 'check', state: 'done', seconds: 3, costUsd: 0.1 }], spentUsd: 0.1, at: '2026-12-02T12:00:00.000Z', left: o }))
    for (const good of [left, { ...left, lines: [] }, { ...left, notChecked: 'budget', lines: [] }, { ...left, more: 4 }, { ...left, lines: [{ weight: 'note', rule: 'Names', text: 'x' }] }]) expect([good, rejection(good)]).toEqual([good, null])
    for (const bad of [
      null, { ...left, at: 'now' }, { lines: [] }, { ...left, notChecked: 'lunch' }, { ...left, more: 0 }, { ...left, diff: '+1' }, { ...left, lines: Array.from({ length: 21 }, () => line) },
      ...[{ weight: 'nothing' }, { text: '' }, { text: 't'.repeat(601) }, { place: 'p'.repeat(401) }, { rule: 'r'.repeat(201) }, { criterion: 0 }, { code: 'x' }].map((o) => ({ ...left, lines: [{ ...line, ...o }] })),
    ]) expect([bad, rejection(bad)]).toEqual([bad, 'invalid_data'])
  })

  test('CWK-4: work_item_thread.tried takes a result, a sentence and a second for each line, and nothing of the change', () => {
    const line = { line: 1, text: 'It holds', result: 'holds', sentence: 'It did.' }
    const base = { runId: 'run_1', threadId: 'thr_1', round: 1, time: 1, state: 'tried', kind: 'api', lines: [line], extras: [], phone: false, refused: [], at: '2026-12-02T12:00:00.000Z' }
    const rejection = (o: object) => runnerEventRejection(event('work_item_thread.tried', { ...base, ...o }))
    expect(rejection({})).toBeNull()
    expect(rejection({ state: 'not_started', why: '`npm run dev` ended with exit code 1', lines: [] })).toBeNull()
    for (const bad of [
      { round: 0 }, { round: 21 }, { time: 0 }, { time: 9 }, { state: 'nearly' }, { kind: 'game' }, { why: '' }, { why: 'w'.repeat(261) }, { diff: '+1' }, { recordingSeconds: -1 },
      { lines: Array.from({ length: 21 }, () => line) }, { lines: [{ ...line, result: 'perhaps' }] }, { lines: [{ ...line, sentence: 's'.repeat(301) }] }, { lines: [{ ...line, text: '' }] },
      { lines: [{ ...line, second: 1.5 }] }, { lines: [{ ...line, file: '/work/shop.js' }] }, { extras: Array.from({ length: 4 }, () => ({ what: 'x', result: 'holds', sentence: 'x' })) },
      { refused: ['h'.repeat(254)] }, { at: 'now' },
    ]) expect([bad, rejection(bad)]).toEqual([bad, 'invalid_data'])
  })

  test('the thread, task and warning events take counts and codes only', () => {
    expect(runnerEventRejection(event('thread.finished', {}))).toBeNull()
    expect(runnerEventRejection(event('thread.finished', { messages: -1 }))).toBe('invalid_data')
    expect(runnerEventRejection(event('thread.finished', { messages: 1.5 }))).toBe('invalid_data')
    expect(runnerEventRejection(event('thread.needs_you', { reason: 'lunch' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('thread.failed', { errorCode: 'Has Spaces' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('thread.failed', { errorCode: 'x'.repeat(61) }))).toBe('invalid_data')
    expect(runnerEventRejection(event('thread.reminder', { dueAt: 'tomorrow' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('thread.resume_limit', { resumes: 3 }))).toBe('invalid_data')
    expect(runnerEventRejection(event('task.finished', { outcome: 'succeeded' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('task.finished', { taskId: 't', outcome: 'maybe' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('runner.warning', {}))).toBe('invalid_data')
    expect(runnerEventRejection(event('session.turn_finished', { model: '' }))).toBe('invalid_data')
  })

  test("WEB-17's warning about a shared AI connection: its org- slug, a known error code and the settings version; never text", () => {
    const warning = { code: AI_CONNECTION_ERROR_WARNING, connectionSlug: 'org-acme-openai', errorCode: 'invalid_api_key', settingsVersion: 4 }
    expect(runnerEventRejection(event('runner.warning', warning))).toBeNull()
    expect(runnerEventRejection(event('runner.warning', { ...warning, connectionSlug: 'acme-openai' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('runner.warning', { ...warning, connectionSlug: 'org-Acme' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('runner.warning', { ...warning, errorCode: 'image_too_large' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('runner.warning', { ...warning, settingsVersion: -1 }))).toBe('invalid_data')
    expect(runnerEventRejection(event('runner.warning', { ...warning, message: '401 Incorrect API key' }))).toBe('invalid_data')
  })

  test('usage.ai_tokens needs every count, never a negative one, and a finite cost', () => {
    const usage = SAMPLES['usage.ai_tokens']
    for (const key of ['model', 'connectionKind', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens', 'costUsd']) {
      const { [key]: _gone, ...rest } = usage
      expect(runnerEventRejection(event('usage.ai_tokens', rest))).toBe('invalid_data')
    }
    expect(runnerEventRejection(event('usage.ai_tokens', { ...usage, inputTokens: -1 }))).toBe('invalid_data')
    expect(runnerEventRejection(event('usage.ai_tokens', { ...usage, costUsd: -0.01 }))).toBe('invalid_data')
    expect(runnerEventRejection(event('usage.ai_tokens', { ...usage, connectionKind: 'free' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('usage.ai_tokens', { ...usage, costUsd: 0 }))).toBeNull()
  })

  test("the route's body takes 1 to 100 events of any shape, so each one is judged on its own", () => {
    expect(RunnerEventsBody.safeParse({ events: [] }).success).toBe(false)
    expect(RunnerEventsBody.safeParse({ events: [null, 1, 'x', { type: 'nope' }] }).success).toBe(true)
    expect(RunnerEventsBody.safeParse({ events: Array.from({ length: 101 }, () => ({})) }).success).toBe(false)
    expect(RunnerEventsBody.safeParse({ events: [{}], extra: true }).success).toBe(false)
    expect(RunnerEventsBody.safeParse({}).success).toBe(false)
  })

  test('the request holds 1 to 100 events, and the answer accepts extra fields', () => {
    expect(RunnerEventsRequest.safeParse({ events: [] }).success).toBe(false)
    expect(RunnerEventsRequest.safeParse({ events: Array.from({ length: 101 }, () => event('repository.trusted', SAMPLES['repository.trusted'])) }).success).toBe(false)
    expect(RunnerEventsRequest.safeParse({ events: [event('repository.trusted', SAMPLES['repository.trusted'])] }).success).toBe(true)
    expect(RunnerEventsResponse.parse({ accepted: 1, rejected: [{ id: 'e1', reason: 'unknown_type' }], later: true }).accepted).toBe(1)
  })
})
