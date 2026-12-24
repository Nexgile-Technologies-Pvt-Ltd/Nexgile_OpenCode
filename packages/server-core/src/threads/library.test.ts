/**
 * THR-19 (#160): a file a thread delivers in its report (`report_to_project` `delivered`) is
 * copied into the project's Library with the thread; one outside where it works is left out.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadReportCallbacks, forgetThreadSessions } from '@nexgile/shared/agent'
import { createProject, listProjectLibrary, loadProject, loadProjectById } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadReportEventText } from '@nexgile/shared/threads/wake'
import { getSessionPath } from '@nexgile/shared/sessions'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { reportFromTool, ThreadRunner, type ThreadRunnerSessions } from './runner'

class FakeSessions {
  private created = 0
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly turns = new Map<string, () => void>()
  readonly api = {
    createSession: async () => ({ id: `s${++this.created}` }) as never,
    sendMessage: (sessionId: string) => new Promise<void>(resolve => { this.turns.set(sessionId, resolve) }),
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
  } as unknown as ThreadRunnerSessions

  end(sessionId: string) {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText: 'Done.' })
    this.turns.get(sessionId)?.()
  }
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let runner: ThreadRunner

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr19-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
  runner = new ThreadRunner(
    { sessions: sessions.api, settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }), changed: () => {}, isFolderTrusted: () => true, retries: false },
    (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
  )
})

afterEach(() => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

async function startThread(): Promise<{ slug: string; thread: ThreadRecord }> {
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  const thread: ThreadRecord = {
    id: newThreadsId('thr'), title: 'Quarterly report', task: 'Write the report', createdAt: new Date().toISOString(),
    folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [],
  }
  updateThreads(root, project.slug, threads => { threads.push(thread) })
  appendProjectChatEntry(root, project.slug, { id: newThreadsId('msg'), at: thread.createdAt, kind: 'thread_card', threadId: thread.id, title: thread.title })
  await runner.schedule('ws', project.id)
  return { slug: project.slug, thread }
}

describe('files a thread delivers', () => {
  it('appear in the Library with the thread that delivered them', async () => {
    const { slug, thread } = await startThread()
    mkdirSync(join(folder, 'out'))
    writeFileSync(join(folder, 'out', 'report.md'), '# Q3\n')
    writeFileSync(join(dir, 'secret.txt'), 'not where it works')
    await getThreadReportCallbacks('s1')!.report({
      outcome: 'finished', summary: 'Wrote the report.', did: 'Wrote out/report.md.',
      delivered: ['out/report.md', join(dir, 'secret.txt')],
    })
    sessions.end('s1')
    await runner.settled()

    const library = listProjectLibrary(root, slug)
    expect(library.map(e => [e.name, e.origin, e.threadId, e.threadTitle])).toEqual([['report.md', 'produced', thread.id, 'Quarterly report']])
    expect(readFileSync(library[0]!.absolutePath, 'utf8')).toBe('# Q3\n')
    // The report keeps what it delivered: the card and the coordinator say so.
    const record = readThreadsIndex(root, slug).threads.find(t => t.id === thread.id)!
    expect(record.lastReport?.report.delivered).toEqual(['out/report.md', join(dir, 'secret.txt')])
    const card = readProjectChat(root, slug).find(e => e.kind === 'thread_report')
    expect(card?.kind === 'thread_report' && card.report.delivered).toEqual(['out/report.md', join(dir, 'secret.txt')])
    const told = threadReportEventText(record, record.lastReport!.report).split('\n')
    expect(told).toContain("Delivered (copied into the project's Library): out/report.md")
    expect(told.find(line => line.startsWith('Named as delivered but not in the project\'s Library'))).toEndWith(join(dir, 'secret.txt'))
  })

  it('may be what a tool of its session made, outside where it works', async () => {
    const { slug } = await startThread()
    const data = join(getSessionPath(root, 's1'), 'data')
    mkdirSync(data, { recursive: true })
    writeFileSync(join(data, 'table.json'), '{}')
    const other = join(getSessionPath(root, 's2'), 'data')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'theirs.json'), '{}')
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 's', did: 'd', delivered: [join(data, 'table.json'), join(other, 'theirs.json')] })
    sessions.end('s1')
    await runner.settled()
    expect(listProjectLibrary(root, slug).map(e => e.name)).toEqual(['table.json'])
  })

  it('reads delivered from the tool, dropping empty and repeated paths', () => {
    const report = reportFromTool({ task: 't' }, { outcome: 'finished', summary: 's', did: 'd', delivered: ['a.md', ' ', 'a.md', 'b.csv'] })
    expect(report.delivered).toEqual(['a.md', 'b.csv'])
    expect(reportFromTool({ task: 't' }, { outcome: 'finished', summary: 's', did: 'd', delivered: null }).delivered).toBeUndefined()
  })
})
