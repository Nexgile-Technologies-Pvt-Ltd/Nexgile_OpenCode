/**
 * THR-18 (#159): the person's marks on a thread (Rename…, Pin, Color, Snooze) and its unread
 * dot. They are kept on the thread in threads.json, so they survive an app restart; a snooze
 * that no longer holds is taken off when the page reads the project.
 *
 * THR-06 (#147): the "Done when" lines the person edits on a thread's card.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject } from '@nexgile/shared/projects'
import { newThreadsId, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { isSnoozed } from '@nexgile/shared/threads/overview'
import { ThreadsService, threadChecksOf } from './service'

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
    const saved = service().setDoneWhen('ws', project.id, thread.id, '- npm test passes\n\n2. GET /health returns 200 \n')
    expect(saved.doneWhen).toEqual(['npm test passes', 'GET /health returns 200'])
    const after = readThreadsIndex(root, project.slug).threads[0]!
    expect(after.verification).toBeUndefined()
    expect(after.pendingNotes).toEqual(['The person changed how your work is checked. Your "Done when" lines are now:\n- npm test passes\n- GET /health returns 200\nYour report answers each of them.'])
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
