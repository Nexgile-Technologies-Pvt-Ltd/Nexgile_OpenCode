/**
 * THR-18 (#159): the person's marks on a thread (Rename…, Pin, Color, Snooze) and its unread
 * dot. They are kept on the thread in threads.json, so they survive an app restart; a snooze
 * that no longer holds is taken off when the page reads the project.
 *
 * THR-06 (#147): the "Done when" lines the person edits on a thread's card.
 *
 * THR-07 (#148): the thread pane's steps and Profile of this thread, and What went wrong?.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SIDE_REQUEST_MAX_TOKENS } from '@nexgile/shared/agent'
import { createProject } from '@nexgile/shared/projects'
import { newThreadsId, readProjectChat, readThreadsIndex, updateThreads, updateThreadsIndex, type ThreadRecord } from '@nexgile/shared/threads'
import { isSnoozed } from '@nexgile/shared/threads/overview'
import { INSIGHTS_TIMEOUT_MS, ThreadsService, threadChecksOf } from './service'

let dir: string
let root: string
let changes: number
const renamed: Array<[string, string]> = []
const service = () => new ThreadsService({
  resolveWorkspaceRoot: () => root,
  onChanged: () => { changes++ },
  sessions: { renameSession: async (id: string, name: string) => { renamed.push([id, name]) } } as never,
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr18-'))
  root = join(dir, 'workspace')
  changes = 0
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

function addThread(slug: string, over: Partial<ThreadRecord> = {}): ThreadRecord {
  const thread: ThreadRecord = {
    id: newThreadsId('thr'), title: 'Add health check', task: 'Add GET /health', createdAt: new Date().toISOString(),
    folder: dir, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], sessionId: 's1', ...over,
  }
  updateThreads(root, slug, threads => { threads.push(thread) })
  return thread
}

describe('thread marks (THR-18)', () => {
  it('pin, color and snooze survive a restart (a new service reads them from disk)', () => {
    const project = createProject(root, { name: 'Shop' })
    const thread = addThread(project.slug, { running: true })
    const until = new Date(Date.now() + 3_600_000).toISOString()
    service().setThreadMarks('ws', project.id, thread.id, { pinned: true })
    service().setThreadMarks('ws', project.id, thread.id, { color: 'blue' })
    service().setThreadMarks('ws', project.id, thread.id, { snooze: { until } })
    expect(changes).toBe(3)

    const after = service().getProjectState('ws', project.slug).threads[0]!
    expect(after).toMatchObject({ pinned: true, color: 'blue', snoozed: { until } })
    expect(isSnoozed(after)).toBe(true)

    service().setThreadMarks('ws', project.id, thread.id, { pinned: false, color: null, snooze: null })
    const cleared = readThreadsIndex(root, project.slug).threads[0]!
    expect(cleared.pinned).toBeUndefined()
    expect(cleared.color).toBeUndefined()
    expect(cleared.snoozed).toBeUndefined()
  })

  it('renames with 1 to 80 characters, and refuses anything else', () => {
    const project = createProject(root, { name: 'Shop' })
    const thread = addThread(project.slug)
    renamed.length = 0
    expect(service().setThreadMarks('ws', project.id, thread.id, { title: '  Health  check ' }).title).toBe('Health check')
    // Its chat takes the new title too.
    expect(renamed).toEqual([['s1', 'Health check']])
    expect(() => service().setThreadMarks('ws', project.id, thread.id, { title: ' ' })).toThrow("A thread's title needs 1 to 80 characters.")
    expect(() => service().setThreadMarks('ws', project.id, thread.id, { title: 'x'.repeat(81) })).toThrow('1 to 80')
    expect(readThreadsIndex(root, project.slug).threads[0]!.title).toBe('Health check')
  })

  it('refuses a color not in the list, a snooze in the past and an unknown thread', () => {
    const project = createProject(root, { name: 'Shop' })
    const thread = addThread(project.slug)
    expect(() => service().setThreadMarks('ws', project.id, thread.id, { color: 'pink' as never })).toThrow('Unknown color')
    expect(() => service().setThreadMarks('ws', project.id, thread.id, { snooze: { until: '2020-01-01T00:00:00.000Z' } })).toThrow('later than now')
    expect(() => service().setThreadMarks('ws', project.id, 'thr_nope', { pinned: true })).toThrow('Thread not found')
  })

  it('takes a snooze off once the thread needs you for something new', () => {
    const project = createProject(root, { name: 'Shop' })
    const thread = addThread(project.slug, { running: true })
    service().setThreadMarks('ws', project.id, thread.id, { snooze: {} })
    expect(service().getProjectState('ws', project.id).threads[0]!.snoozed).toBeDefined()
    // It reports blocked: something new for the person.
    const at = new Date().toISOString()
    updateThreads(root, project.slug, threads => {
      threads[0]!.running = undefined
      threads[0]!.lastReport = { at, report: { outcome: 'blocked', summary: 'Needs a key.', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } }
    })
    expect(service().getProjectState('ws', project.id).threads[0]!.snoozed).toBeUndefined()
    expect(readThreadsIndex(root, project.slug).threads[0]!.snoozed).toBeUndefined()
  })

  it('marks threads read, and does nothing for threads already read', () => {
    const project = createProject(root, { name: 'Shop' })
    const a = addThread(project.slug, { unread: true })
    const b = addThread(project.slug, { unread: true })
    service().markThreadsRead('ws', project.id, [a.id])
    expect(readThreadsIndex(root, project.slug).threads.map(t => !!t.unread)).toEqual([false, true])
    expect(changes).toBe(1)
    service().markThreadsRead('ws', project.id, [a.id])
    expect(changes).toBe(1)
    service().markThreadsRead('ws', project.id, [a.id, b.id])
    expect(readThreadsIndex(root, project.slug).threads.some(t => t.unread)).toBe(false)
  })

  it('drops a color or snooze that cannot be read, and keeps the thread', () => {
    const project = createProject(root, { name: 'Shop' })
    addThread(project.slug)
    const file = join(root, 'projects', project.slug, 'threads', 'threads.json')
    const raw = JSON.parse(readFileSync(file, 'utf-8'))
    raw.threads[0].color = 'pink'
    raw.threads[0].snoozed = { nope: true }
    writeFileSync(file, JSON.stringify(raw))
    const [thread] = readThreadsIndex(root, project.slug).threads
    expect(thread!.color).toBeUndefined()
    expect(thread!.snoozed).toBeUndefined()
  })
})

describe('Done when (THR-06)', () => {
  it('saves the lines from the card, clears the check, and tells a started thread', () => {
    const project = createProject(root, { name: 'Shop' })
    const thread = addThread(project.slug, { doneWhen: ['npm test passes'], verification: { state: 'passed', rounds: 0, at: new Date().toISOString() } })
    updateThreads(root, project.slug, threads => { threads.find(t => t.id === thread.id)!.doneWhenTurns = [{ at: '2026-11-10T10:00:00.000Z', lines: ['Old'], met: [] }] })
    const saved = service().setDoneWhen('ws', project.id, thread.id, '- npm test passes\n\n2. GET /health returns 200 \n')
    // A rewind after this does not bring the old lines back
    expect(saved.doneWhenTurns).toBeUndefined()
    expect(saved.doneWhen).toEqual(['npm test passes', 'GET /health returns 200'])
    const after = readThreadsIndex(root, project.slug).threads[0]!
    expect(after.verification).toBeUndefined()
    expect(after.pendingNotes).toEqual(['The person changed how your work is checked. Your "Done when" lines are now:\n- npm test passes\n- GET /health returns 200\n\nYour report answers each of them.'])
    expect(changes).toBe(1)

    // The same lines again change nothing; none at all tells it they were removed.
    service().setDoneWhen('ws', project.id, thread.id, 'npm test passes\nGET /health returns 200')
    expect(changes).toBe(1)
    service().setDoneWhen('ws', project.id, thread.id, '  ')
    expect(readThreadsIndex(root, project.slug).threads[0]!.doneWhen).toEqual([])
    expect(readThreadsIndex(root, project.slug).threads[0]!.pendingNotes).toHaveLength(2)
  })

  it('does not queue a note for a thread that has not started, and refuses too many or too long lines', () => {
    const project = createProject(root, { name: 'Shop' })
    const thread = addThread(project.slug, { sessionId: undefined })
    service().setDoneWhen('ws', project.id, thread.id, 'npm test passes')
    expect(readThreadsIndex(root, project.slug).threads[0]!.pendingNotes).toBeUndefined()
    const eleven = Array.from({ length: 11 }, (_, i) => `line ${i}`).join('\n')
    expect(() => service().setDoneWhen('ws', project.id, thread.id, eleven)).toThrow('at most 10 "Done when" lines')
    expect(() => service().setDoneWhen('ws', project.id, thread.id, 'x'.repeat(301))).toThrow('at most 300 characters')
    expect(() => service().setDoneWhen('ws', project.id, 'thr_nope', 'x')).toThrow('Thread not found')
  })

  it('reads Verify and Second opinion from the project settings, both off by default', () => {
    expect(threadChecksOf({})).toEqual({ verify: false, secondOpinion: false })
    expect(threadChecksOf({ threadSettings: { verify: true } })).toEqual({ verify: true, secondOpinion: false })
    expect(threadChecksOf({ threadSettings: { verify: 'yes', secondOpinion: true } })).toEqual({ verify: false, secondOpinion: true })
  })
})

describe('the thread pane and What went wrong? (THR-07)', () => {
  const messages = [
    { id: 'm1', role: 'user', content: 'You are a thread…', timestamp: 1 },
    { id: 'm2', role: 'tool', content: '', toolName: 'Bash', toolResult: `npm ERR! missing script: test${'.'.repeat(5000)}`, isError: true, timestamp: 2 },
  ]
  const asked: Array<{ sessionId: string; systemPrompt: string; prompt: string; timeoutMs?: number; maxTokens?: number }> = []
  let answer = ''
  const thinking: Array<[string, string]> = []
  const withModel = () => new ThreadsService({
    resolveWorkspaceRoot: () => root,
    onChanged: () => { changes++ },
    sessions: {
      getSession: async (id: string) => (id === 's1' ? { messages } : null),
      askSessionModel: async (sessionId: string, request: { systemPrompt: string; prompt: string; timeoutMs?: number; maxTokens?: number }) => {
        asked.push({ sessionId, ...request })
        return answer
      },
      setSessionThinkingLevel: (id: string, level: string) => { thinking.push([id, level]) },
    } as never,
  })

  it('gives the pane its steps, each cut at 4,000 characters, and Show more the rest', async () => {
    const project = createProject(root, { name: 'Shop' })
    const thread = addThread(project.slug)
    const { steps } = await withModel().getThreadSteps('ws', project.id, thread.id)
    expect(steps.map(s => s.kind)).toEqual(['task', 'error'])
    expect(steps[1]!.text).toHaveLength(4_000)
    expect(await withModel().getThreadStep('ws', project.id, thread.id, 'm2')).toHaveLength(steps[1]!.chars)
    expect(await withModel().getThreadStep('ws', project.id, thread.id, 'nope')).toBeNull()
  })

  it('looks back over a failed thread and proposes an instruction the person can add', async () => {
    const project = createProject(root, { name: 'Shop', details: '# Shop' })
    const thread = addThread(project.slug, {
      lastReport: { at: new Date().toISOString(), report: { outcome: 'failed', summary: 'npm test has no script.', asked: 'a', did: '', assumed: [], couldNotReach: [], doneWhen: [] } },
    })
    answer = JSON.stringify({
      points: [{ text: 'It ran npm test, but the tests run with pnpm.', evidence: 'Step 2: npm ERR! missing script: test' }],
      instructions: { find: '', replace: 'Run the tests with pnpm test.', why: 'npm has no test script' },
      memory: null,
    })
    asked.length = 0
    const after = await withModel().runInsights('ws', project.id, thread.id)
    expect(asked[0]?.sessionId).toBe('s1')
    // The model call may take as long as the whole request, and think for longer than a plain request's
    expect(asked[0]?.timeoutMs).toBe(INSIGHTS_TIMEOUT_MS)
    expect(asked[0]?.maxTokens).toBeGreaterThan(SIDE_REQUEST_MAX_TOKENS)
    expect(asked[0]?.prompt).toContain('## Its report: failed')
    expect(asked[0]?.prompt).toContain('2. error (Bash): Bash npm ERR! missing script: test')
    expect(after.insights?.instructions?.replace).toBe('Run the tests with pnpm test.')
    expect(readThreadsIndex(root, project.slug).threads[0]!.insights?.points).toHaveLength(1)

    // Use this change: the project's instructions get it; nothing changed before the click.
    expect(JSON.parse(readFileSync(join(root, 'projects', project.slug, 'config.json'), 'utf-8')).details).toBe('# Shop')
    withModel().useInsightsChange('ws', project.id, thread.id)
    expect(JSON.parse(readFileSync(join(root, 'projects', project.slug, 'config.json'), 'utf-8')).details).toBe('# Shop\n\nRun the tests with pnpm test.')
    expect(readThreadsIndex(root, project.slug).threads[0]!.insights?.usedAt).toBeDefined()
    // A second click (or another window) does not add it twice
    expect(() => withModel().useInsightsChange('ws', project.id, thread.id)).toThrow('in the instructions already')
    expect(JSON.parse(readFileSync(join(root, 'projects', project.slug, 'config.json'), 'utf-8')).details).toBe('# Shop\n\nRun the tests with pnpm test.')

    answer = 'I could not decide.'
    await expect(withModel().runInsights('ws', project.id, thread.id)).rejects.toThrow('not in the form asked for')
  })

  it('sends What went wrong?\'s fact to the project chat only once (Remember this)', () => {
    const project = createProject(root, { name: 'Shop' })
    const thread = addThread(project.slug)
    expect(() => withModel().rememberInsights('ws', project.id, thread.id, 'Please save it')).toThrow('nothing to remember')
    const at = new Date().toISOString()
    updateThreads(root, project.slug, threads => {
      threads.find(t => t.id === thread.id)!.insights = { at, points: [], memory: 'The tests run with pnpm.', rememberedAt: at }
    })
    // Sent already (the pane opened again, or another window): refused, nothing posted
    expect(() => withModel().rememberInsights('ws', project.id, thread.id, 'Please save it')).toThrow('sent to the workstream chat already')
    expect(readProjectChat(root, project.slug)).toEqual([])
  })

  it('sets a thread\'s own profile before it starts, and only its effort once it has', () => {
    const project = createProject(root, { name: 'Shop' })
    const queued = addThread(project.slug, { sessionId: undefined })
    expect(withModel().setThreadProfile('ws', project.id, queued.id, { connection: 'cheap', effort: 'high' }).profile).toEqual({ connection: 'cheap', effort: 'high' })
    const started = addThread(project.slug)
    thinking.length = 0
    expect(withModel().setThreadProfile('ws', project.id, started.id, { effort: 'low' }).profile).toEqual({ effort: 'low' })
    expect(thinking).toEqual([['s1', 'low']])
    expect(() => withModel().setThreadProfile('ws', project.id, started.id, { connection: 'cheap' })).toThrow('fixed once it has started')
    expect(() => withModel().setThreadProfile('ws', project.id, started.id, { effort: 'huge' as never })).toThrow('Unknown effort')
  })

  it("follows a started thread's chat that moved to another provider's model, keeping its effort", () => {
    const project = createProject(root, { name: 'Shop' })
    const moved = addThread(project.slug, { sessionId: 's-moved', profile: { connection: 'deepseek', model: 'deepseek-v4-pro', effort: 'high' } })
    const other = addThread(project.slug, { sessionId: 's-other' })
    changes = 0
    service().followSessionProfile('ws', 's-moved', { connection: 'chatgpt', model: 'gpt-6-astra' })
    const after = readThreadsIndex(root, project.slug).threads
    expect(after.find(t => t.id === moved.id)!.profile).toEqual({ connection: 'chatgpt', model: 'gpt-6-astra', effort: 'high' })
    expect(after.find(t => t.id === other.id)!.profile).toBeUndefined()
    expect(changes).toBe(1)
    // The same again changes nothing; a model left to the connection's default drops the model
    service().followSessionProfile('ws', 's-moved', { connection: 'chatgpt', model: 'gpt-6-astra' })
    expect(changes).toBe(1)
    service().followSessionProfile('ws', 's-moved', { connection: 'chatgpt', model: null })
    expect(readThreadsIndex(root, project.slug).threads.find(t => t.id === moved.id)!.profile).toEqual({ connection: 'chatgpt', effort: 'high' })
  })

  it('leaves every thread alone for a chat that is no thread\'s, or with no connection named', () => {
    const project = createProject(root, { name: 'Shop' })
    addThread(project.slug, { sessionId: 's1' })
    const before = readThreadsIndex(root, project.slug)
    changes = 0
    service().followSessionProfile('ws', 'not-a-thread', { connection: 'chatgpt', model: 'gpt-6-astra' })
    service().followSessionProfile('ws', 's1', { connection: null, model: 'gpt-6-astra' })
    expect(readThreadsIndex(root, project.slug)).toEqual(before)
    expect(changes).toBe(0)
  })
})

describe("threads keep their project's modes", () => {
  it("locks every thread's session and the coordinator's when the project is first opened", () => {
    const project = createProject(root, { name: 'Shop' })
    addThread(project.slug, { sessionId: 's1' })
    addThread(project.slug, { sessionId: 's2' })
    addThread(project.slug, { sessionId: undefined })
    updateThreadsIndex(root, project.slug, index => { index.coordinatorSessionId = 'coord-1' })
    const locked: string[] = []
    const threads = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      onChanged: () => {},
      sessions: { lockSessionMode: (id: string) => { locked.push(id) } } as never,
    })
    ;(threads as unknown as { lockThreadModes: (ws: string, id: string) => void }).lockThreadModes('ws', project.id)
    expect(locked).toEqual(['coord-1', 's1', 's2'])
  })

  it("tells the page the coordinator's session (for /context)", () => {
    const project = createProject(root, { name: 'Shop' })
    expect(service().getProjectState('ws', project.slug).coordinatorSessionId).toBeUndefined()
    updateThreadsIndex(root, project.slug, index => { index.coordinatorSessionId = 'coord-1' })
    expect(service().getProjectState('ws', project.slug).coordinatorSessionId).toBe('coord-1')
  })
})
