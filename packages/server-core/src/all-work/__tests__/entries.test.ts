/** What a chat and a thread are in the list of all work (CLI-8), and what can be answered there. */
import { describe, expect, test } from 'bun:test'
import { AllWorkEntry, type AllWorkEntry as Told, ALL_WORK_LIMITS, ALL_WORK_THREAD_WORDS } from '@nexgile/platform-client'
import { ALL_WORK_PER_CALL, RUNNER_MAX_BODY_BYTES } from '@nexgile/platform-client/internal'
import type { PermissionRequest, UserQuestionRequest } from '@nexgile/shared/protocol'
import { THREAD_WORDS, WORK_KINDS, WORK_LIMITS, WORK_OPEN_REASONS, WORK_STATES, type WorkEntry } from '@nexgile/shared/all-work/types'
import { threadRecordSchema, type ThreadRecord } from '@nexgile/shared/threads/types'
import type { ChatNow } from '../../sessions/session-manager/all-work'
import { askOfChat, chatEntry, threadEntry } from '../entries'

const NOW = Date.parse('2026-12-30T12:00:00.000Z')
const WHERE = { repository: 'acme/shop-demo', folder: null, branch: 'fix/export' }
/** A key as a program writes one; it opens nothing. */
const SECRET = `ghp_${'A1b2C3d4E5'.repeat(4).slice(0, 36)}`

const chat = (more: Partial<ChatNow> = {}): ChatNow => ({
  id: 'c1', title: 'Fix the export', isHidden: false, parentId: null, isArchived: false, hasMoved: false, isEmpty: false, isProcessing: false, asks: {}, endedWith: null, doing: null,
  last: { id: 'm1', text: null }, folder: null, projectId: null, costUsd: 0, pullRequest: null, startedAt: NOW - 3_600_000, changedAt: NOW - 60_000, ...more,
})
const permission = (more: Partial<PermissionRequest> = {}): PermissionRequest => ({ requestId: 'r1', sessionId: 'c1', type: 'bash', toolName: 'Bash', command: 'bun test', description: '', ...more }) as PermissionRequest
const asked = (more: Partial<PermissionRequest>) => askOfChat({ pendingPermissions: [permission(more)] })
const question = (more: Partial<Extract<UserQuestionRequest, { kind: 'questions' }>['questions'][0]> = {}) =>
  askOfChat({ pendingUserQuestions: [{ requestId: 'q1', sessionId: 'c1', kind: 'questions', questions: [{ id: 'one', question: 'CSV or JSON?', options: [{ label: 'CSV' }, { label: 'JSON' }], ...more }] } as unknown as UserQuestionRequest] })
const thread = (more: Record<string, unknown> = {}): ThreadRecord => threadRecordSchema.parse({ id: 't1', title: 'Fix login', task: 'Do it', createdAt: '2026-12-30T09:00:00.000Z', folder: '/w', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], sessionId: 's1', ...more })
const report = (outcome: string, more: Record<string, unknown> = {}) => ({ lastReport: { at: '2026-12-30T11:00:00.000Z', report: { outcome, asked: 'Do it', did: 'Did it', summary: 'Wrote the export', assumed: [], couldNotReach: [], doneWhen: [], ...more } } })
const ofThread = (more: Record<string, unknown>, others: ThreadRecord[] = [], itsChat?: ChatNow) => {
  const one = thread(more)
  return threadEntry(one, [one, ...others], { id: 'p1', name: 'Shop' }, itsChat, WHERE, NOW)
}

test('the entry of the app and the one of the platform are the same', () => {
  // Both of these are errors of the type check when one gets a field that the other does not have
  const there: Told = null as unknown as WorkEntry
  const here: WorkEntry = null as unknown as Told
  expect([there, here] as unknown[]).toEqual([null, null])
  const { id, title, question: words, choices, choice, doing, result, place, answer, entries } = ALL_WORK_LIMITS
  expect({ id, title, question: words, choices, choice, doing, result, place, answer, entries }).toEqual({ ...WORK_LIMITS })
  expect([AllWorkEntry.shape.kind.options, AllWorkEntry.shape.state.options, ALL_WORK_THREAD_WORDS] as unknown[]).toEqual([[...WORK_KINDS], [...WORK_STATES], THREAD_WORDS])
  for (const why of WORK_OPEN_REASONS) expect(AllWorkEntry.shape.ask.safeParse({ id: 'a', kind: 'open', why, text: null }).success).toBe(true)
})

test('a call with the largest entries fits into a body', () => {
  const long = (max: number) => '界'.repeat(max)
  const { title, question: words, choice, choices, doing, result, place } = WORK_LIMITS
  const largest: Told = AllWorkEntry.parse({
    kind: 'thread', id: 'x'.repeat(200), project: { id: 'x'.repeat(200), name: long(title) }, title: long(title), state: 'waits', isWaiting: true, isInTurn: true,
    ask: { id: 'x'.repeat(400), kind: 'question', text: long(words), choices: Array.from({ length: choices }, () => long(choice)) }, doing: long(doing), result: long(result),
    repository: long(place), folder: null, branch: long(place), costUsd: 1, pullRequest: { number: 1, url: `https://a.test/${'x'.repeat(1_900)}`, state: 'open' }, isClosed: false,
    startedAt: new Date(NOW).toISOString(), changedAt: new Date(NOW).toISOString(),
  })
  expect(Buffer.byteLength(JSON.stringify(Array.from({ length: ALL_WORK_PER_CALL }, () => largest)))).toBeLessThan(RUNNER_MAX_BODY_BYTES * 0.9)
})

describe('what can be answered in the list', () => {
  test('a command and a tool of a program, whole; the reason that a rule gives', () => {
    expect(asked({})).toEqual({ id: 'r1', kind: 'approve', does: 'run', text: 'bun test', reason: null })
    expect(asked({ command: 'git push\n  origin main' })).toMatchObject({ kind: 'approve', text: 'git push\n  origin main' })
    expect(asked({ type: 'mcp_mutation', toolName: 'mcp__linear__create_issue', command: undefined, arguments: [{ name: 'title', value: 'Export' }] as never })).toMatchObject({ kind: 'approve', does: 'use', text: 'linear / create_issue\ntitle: Export' })
  })

  test('not: a merge, a push to the main branch or by force, the end of a branch, because a talk says yes to what stands in the list', () => {
    for (const command of ['gh pr merge 7', 'git push origin main', 'git push --force', 'git push origin --delete x', 'az repos pr update --id 7 --status completed']) {
      expect(asked({ command })).toEqual({ id: 'r1', kind: 'open', why: 'careful', text: command } as never)
    }
    expect(asked({ type: 'mcp_mutation', toolName: 'mcp__forge__merge_pull_request', command: undefined, arguments: [{ name: 'number', value: '7' }] as never })).toMatchObject({ kind: 'open', why: 'careful' })
    const merge = [{ name: 'method', value: 'PUT' }, { name: 'path', value: '/repos/a/b/pulls/7/merge' }]
    expect(asked({ type: 'api_mutation', toolName: 'mcp__forge__api_forge', command: 'PUT /repos/a/b/pulls/7/merge', arguments: merge as never })).toMatchObject({ kind: 'open', why: 'careful' })
  })

  test('not: what is asked each time, an edit, one that is too long, one that is not shown whole, one with a secret, and every kind that nobody named', () => {
    expect(asked({ alwaysAsk: true } as never)).toMatchObject({ kind: 'open', why: 'careful' })
    expect(asked({ risks: ['deletes'] } as never)).toMatchObject({ kind: 'open', why: 'careful' })
    expect(asked({ command: undefined })).toMatchObject({ kind: 'open', why: 'careful' })
    expect(asked({ type: 'file_write', toolName: 'Write', command: '/w/a.ts' })).toMatchObject({ kind: 'open', why: 'edit' })
    expect(asked({ command: `echo ${'x'.repeat(1_000)}` })).toMatchObject({ kind: 'open', why: 'long' })
    expect(asked({ type: 'api_mutation', arguments: [{ name: 'body', value: 'x', more: 5 }] as never })).toMatchObject({ kind: 'open', why: 'long' })
    // It reads as another command than the one that runs
    expect(asked({ command: 'rm -rf \u202Etset nub' })).toMatchObject({ kind: 'open', why: 'long' })
    const secret = asked({ command: `curl -H "Authorization: Bearer ${SECRET}" https://api.test` })
    expect(secret).toMatchObject({ kind: 'open', why: 'long' })
    expect(JSON.stringify(secret)).not.toContain(SECRET)
    for (const type of ['admin_approval', 'supervised_review', 'computer_use', 'something_new']) expect(asked({ type } as never)).toMatchObject({ kind: 'open', why: 'other' })
  })

  test('a question with up to four short answers; a longer one, one with more of them and a form are answered in the chat', () => {
    expect(question()).toEqual({ id: 'q1', kind: 'question', text: 'CSV or JSON?', choices: ['CSV', 'JSON'] })
    const options = (n: number, label = 'x') => ({ options: Array.from({ length: n }, (_, i) => ({ label: `${label}${i}` })) })
    expect(question(options(4) as never)).toMatchObject({ kind: 'question' })
    expect(question(options(5) as never)).toMatchObject({ kind: 'open', why: 'long' })
    expect(question(options(2, 'y'.repeat(200)) as never)).toMatchObject({ kind: 'open', why: 'long' })
    expect(question({ multiple: true } as never)).toMatchObject({ kind: 'open', why: 'form' })
    expect(question({ question: 'z'.repeat(1_001) })).toMatchObject({ kind: 'open', why: 'long' })
  })

  test('the first of several, and an approval before a question', () => {
    expect(askOfChat({ pendingPermissions: [permission(), permission({ requestId: 'r2' })] })!.id).toBe('r1')
    expect(askOfChat({})).toBeNull()
  })
})

describe('a chat', () => {
  const entry = (more: Partial<ChatNow>, last: string | null = null) => chatEntry(chat(more), null, WHERE, last, NOW)

  test('works, waits, ended, failed, was stopped', () => {
    expect(entry({ isProcessing: true, doing: 'Reads the code' })).toMatchObject({ state: 'works', isWaiting: false, isInTurn: true, doing: 'Reads the code' })
    expect(entry({ isProcessing: true, asks: { pendingPermissions: [permission()] } })).toMatchObject({ state: 'waits', isWaiting: true, isInTurn: true })
    expect(entry({}, 'Done.')).toMatchObject({ state: 'finished', isWaiting: false, isInTurn: false, result: 'Done.' })
    expect(entry({ endedWith: 'error' }, 'No credit')).toMatchObject({ state: 'failed', isWaiting: false, result: 'No credit' })
    expect(entry({ endedWith: 'stop' })).toMatchObject({ state: 'stopped', isWaiting: false })
  })

  test('a plan waits for seven days, a sign-in until somebody signs in, and one that is put away for nobody', () => {
    expect(entry({ endedWith: 'plan' }, 'The plan')).toMatchObject({ state: 'waits', isWaiting: true, ask: { kind: 'open', why: 'plan', text: 'The plan' } })
    expect(entry({ endedWith: 'plan', changedAt: NOW - 8 * 86_400_000 })).toMatchObject({ state: 'finished', isWaiting: false })
    expect(entry({ endedWith: 'sign_in' })).toMatchObject({ isWaiting: true, ask: { why: 'sign_in' } })
    expect(entry({ endedWith: 'plan', isArchived: true })).toMatchObject({ isWaiting: false, isClosed: true })
    expect(entry({ hasMoved: true })).toMatchObject({ isClosed: true })
  })

  test('no secret leaves it, and nothing is longer than the platform takes', () => {
    const long = `${SECRET} ${'word '.repeat(500)}`
    const one = entry({ title: long, doing: long, isProcessing: true, costUsd: 0.123456 }, long)
    expect(JSON.stringify(one)).not.toContain(SECRET)
    expect(AllWorkEntry.parse(one)).toEqual(one)
    expect(one.costUsd).toBe(0.1235)
    expect(entry({ costUsd: Number.NaN }).costUsd).toBe(0)
    expect(entry({ title: '  a\n\n \u202Eb\u2069 שלום ' }).title).toBe('a b שלום')
  })
})

describe('a thread', () => {
  test('its states', () => {
    expect(ofThread({ running: true }, [], chat({ doing: 'Runs the tests', costUsd: 1.5 }))).toMatchObject({ state: 'works', isInTurn: true, doing: 'Runs the tests', costUsd: 1.5, project: { name: 'Shop' } })
    expect(ofThread({ sessionId: undefined })).toMatchObject({ state: 'queued', isWaiting: false })
    expect(ofThread(report('finished'))).toMatchObject({ state: 'finished', isWaiting: false, result: 'Wrote the export', changedAt: '2026-12-30T11:00:00.000Z' })
    expect(ofThread(report('failed'))).toMatchObject({ state: 'failed', isWaiting: true, ask: null })
    expect(ofThread({ ...report('failed'), resolvedAt: '2026-12-30T11:30:00.000Z' })).toMatchObject({ isWaiting: false, isClosed: true, changedAt: '2026-12-30T11:30:00.000Z' })
  })

  test('its question is answered with a message; one that is blocked takes one too', () => {
    const asks = ofThread(report('blocked', { waitsOn: 'the format', question: { text: 'CSV or JSON?', suggestions: ['CSV', 'JSON'] } }))
    expect(asks).toMatchObject({ state: 'waits', isWaiting: true, isInTurn: false, ask: { kind: 'question', text: 'CSV or JSON?', choices: ['CSV', 'JSON'] } })
    expect(asks.ask!.id).toStartWith(THREAD_WORDS)
    const blocked = ofThread(report('blocked', { waitsOn: 'the key of the shop' }))
    expect(blocked).toMatchObject({ isWaiting: true, ask: { kind: 'question', text: 'the key of the shop', choices: [] } })
    expect(blocked.ask!.id).toStartWith(THREAD_WORDS)
  })

  test('what it asks in a turn, since it asks it', () => {
    const one = ofThread({ running: true, needsYou: true, asks: [{ id: 'a1', at: '2026-12-30T11:45:00.000Z', kind: 'bash', tool: 'Bash', command: 'git push' }] })
    expect(one).toMatchObject({ state: 'waits', isWaiting: true, isInTurn: true, ask: { id: 'a1', kind: 'approve', does: 'run', text: 'git push' }, changedAt: '2026-12-30T11:45:00.000Z' })
    expect(ofThread({ running: true, needsYou: true })).toMatchObject({ isWaiting: true, ask: { kind: 'open', why: 'other' } })
  })
})
