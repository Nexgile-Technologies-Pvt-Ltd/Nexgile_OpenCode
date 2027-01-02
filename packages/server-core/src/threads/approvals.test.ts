/**
 * THR-22 (#163): approvals from threads. A thread asking to run a command its settings do not
 * allow waits under Needs you with what it asks; the person's Approve lets it go on, Deny refuses,
 * and Allow for this thread approves this and every later ask until its chat stops. Thread
 * approvals (Project settings) reach its session as permission rules.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadApprovals, getThreadReportCallbacks, getThreadReviewRequest, forgetThreadSessions } from '@nexgile/shared/agent'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readThreadsIndex, updateThreads, type ThreadAsk, type ThreadRecord } from '@nexgile/shared/threads'
import { threadState } from '@nexgile/shared/threads/state'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'

interface Pending extends Pick<ThreadAsk, 'arguments' | 'change'> { requestId: string; type?: string; toolName?: string; command?: string; description?: string; alwaysAsk?: string; at?: string; sessionId?: string; subtask?: string }

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent = new Map<string, string>()
  readonly answers: Array<{ sessionId: string; requestId: string; allowed: boolean }> = []
  readonly pending = new Map<string, Pending[]>()
  /** The sub-tasks each session waits for (new_task), with their mode's name. */
  readonly subtasks = new Map<string, Array<{ id: string; mode: string }>>()
  readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly activity = new Map<string, () => void>()
  private readonly turns = new Map<string, () => void>()

  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    sendMessage: (sessionId: string, message: string) => {
      this.sent.set(sessionId, message)
      return new Promise<void>(resolve => { this.turns.set(sessionId, resolve) })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: (sessionId: string, listener: () => void) => {
      this.activity.set(sessionId, listener)
      return () => { this.activity.delete(sessionId) }
    },
    cancelProcessing: async (sessionId: string) => { this.end(sessionId, 'interrupted') },
    isWaitingForPerson: (sessionId: string) => (this.pending.get(sessionId)?.length ?? 0) > 0,
    // As SessionManager: with `subtasks`, the prompts of the sub-tasks it waits for, named
    pendingPermissionAsks: (sessionId: string, options?: { subtasks?: boolean }) => [
      ...(this.pending.get(sessionId) ?? []),
      ...(options?.subtasks ? (this.subtasks.get(sessionId) ?? []).flatMap(sub => (this.pending.get(sub.id) ?? []).map(p => ({ ...p, sessionId: sub.id, subtask: sub.mode }))) : []),
    ],
    respondToPermission: (sessionId: string, requestId: string, allowed: boolean) => {
      const list = this.pending.get(sessionId) ?? []
      if (!list.some(p => p.requestId === requestId)) return false
      this.pending.set(sessionId, list.filter(p => p.requestId !== requestId))
      this.answers.push({ sessionId, requestId, allowed })
      return true
    },
  } as unknown as ThreadRunnerSessions

  /** The thread's agent asks the person (a permission prompt), and announces activity as the app does. */
  ask(sessionId: string, request: Pending) {
    this.pending.set(sessionId, [...(this.pending.get(sessionId) ?? []), { at: '2026-11-10T10:00:00.000Z', ...request }])
    this.activity.get(sessionId)?.()
  }

  /** The app announces activity on the session (a sub-task's prompt closed: subtask_ask). */
  notify(sessionId: string) {
    this.activity.get(sessionId)?.()
  }

  /** A sub-task the thread waits for asks the person: the app tells the thread's session (subtask_ask). */
  subtaskAsk(parentId: string, childId: string, request: Pending) {
    this.pending.set(childId, [...(this.pending.get(childId) ?? []), { at: '2026-11-10T10:00:00.000Z', ...request }])
    this.activity.get(parentId)?.()
  }

  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText?: string) {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason, finalText })
    this.turns.get(sessionId)?.()
  }
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let runner: ThreadRunner

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thread-asks-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
  runner = newRunner()
})

const newRunner = () => new ThreadRunner(
  { sessions: sessions.api, settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 1 }), changed: () => {}, isFolderTrusted: () => true },
  (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
)

afterEach(async () => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  // On Windows a process the code started can hold a file for a moment after the test (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await Bun.sleep(100)
    }
  }
})

function addThreads(slug: string, titles: string[]): ThreadRecord[] {
  const made = titles.map((title, i) => ({
    id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: new Date(Date.UTC(2026, 10, 10, 0, 0, i)).toISOString(),
    folder, isolation: 'worktree' as const, waitsFor: [], doneWhen: [], labels: [],
  }))
  updateThreads(root, slug, threads => { threads.push(...made) })
  for (const th of made) appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title: th.title })
  return made
}

const thread = (slug: string, title: string) => readThreadsIndex(root, slug).threads.find(th => th.title === title)!
const settle = () => Bun.sleep(250)

async function startOne(threadSettings?: Parameters<typeof updateProject>[2]['threadSettings']) {
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  if (threadSettings) updateProject(root, project.slug, { threadSettings })
  addThreads(project.slug, ['Tests', 'Next'])
  await runner.schedule('ws', project.id)
  return project
}

describe('approvals from threads', () => {
  it('keeps what a connector is called with and what an edit changes, so the card can show it', async () => {
    const project = await startOne({ approvals: { autoMode: false } })
    const change = { lines: [{ kind: 'added' as const, text: 'const days = 90' }], added: 1, removed: 0 }
    sessions.ask('s1', { requestId: 'req_1', type: 'mcp_mutation', toolName: 'mcp__chat__post', description: 'MCP: chat/post', arguments: [{ name: 'text', value: 'Done.' }] })
    sessions.ask('s1', { requestId: 'req_2', type: 'file_write', toolName: 'Write', command: 'src/a.ts', description: 'Write: src/a.ts', change })
    await settle()
    const asks = thread(project.slug, 'Tests').asks!
    expect(asks[0]!.arguments).toEqual([{ name: 'text', value: 'Done.' }])
    expect(asks[1]!.change).toEqual(change)
  })

  it('a thread asking to run a non-allowed command appears under Needs you and continues after approval', async () => {
    const project = await startOne({ approvals: { autoMode: false } })
    expect(sessions.created[0]!.permissionMode).toBeUndefined()
    expect(threadState(thread(project.slug, 'Tests'))).toBe('working')

    sessions.ask('s1', { requestId: 'req_1', type: 'bash', toolName: 'Bash', command: 'npm test', description: 'Run npm test' })
    await settle()
    const asking = thread(project.slug, 'Tests')
    expect(threadState(asking)).toBe('needs_you')
    expect(asking.asks).toEqual([{ id: 'req_1', at: '2026-11-10T10:00:00.000Z', kind: 'bash', tool: 'Bash', command: 'npm test', description: 'Run npm test' }])
    // Waiting on the person frees its place: the next thread starts.
    await runner.schedule('ws', project.id)
    expect(threadState(thread(project.slug, 'Next'))).toBe('working')

    const answered = runner.answerAsk('ws', project.slug, asking.id, 'req_1', 'approve')
    expect(sessions.answers).toEqual([{ sessionId: 's1', requestId: 'req_1', allowed: true }])
    expect(answered.asks).toBeUndefined()
    expect(threadState(answered)).toBe('working')

    // It goes on and finishes.
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Tests pass.', asked: 'Do Tests', did: 'Ran npm test', assumed: [], couldNotReach: [], doneWhen: [] } as never)
    sessions.end('s1')
    await runner.settled()
    expect(threadState(thread(project.slug, 'Tests'))).toBe('finished')
  })

  it('Deny refuses the ask, and an ask answered meanwhile is refused', async () => {
    const project = await startOne()
    sessions.ask('s1', { requestId: 'req_1', type: 'bash', toolName: 'Bash', command: 'rm -rf build' })
    await settle()
    const id = thread(project.slug, 'Tests').id
    runner.answerAsk('ws', project.slug, id, 'req_1', 'deny')
    expect(sessions.answers).toEqual([{ sessionId: 's1', requestId: 'req_1', allowed: false }])
    expect(() => runner.answerAsk('ws', project.slug, id, 'req_1', 'approve')).toThrow('answered already')
    expect(thread(project.slug, 'Tests').needsYou).toBeUndefined()
  })

  it('Allow for this thread approves this ask and every later one until its chat stops, but not an admin prompt', async () => {
    const project = await startOne()
    sessions.ask('s1', { requestId: 'req_1', type: 'bash', toolName: 'Bash', command: 'npm test' })
    sessions.ask('s1', { requestId: 'req_2', type: 'file_write', toolName: 'Write', command: join(folder, 'a.ts') })
    sessions.ask('s1', { requestId: 'req_3', type: 'admin_approval', toolName: 'Bash', command: 'sudo apt install jq' })
    await settle()
    const id = thread(project.slug, 'Tests').id
    expect(thread(project.slug, 'Tests').asks?.map(a => a.id)).toEqual(['req_1', 'req_2', 'req_3'])

    const after = runner.answerAsk('ws', project.slug, id, 'req_1', 'allow_thread')
    expect(sessions.answers.map(a => [a.requestId, a.allowed])).toEqual([['req_1', true], ['req_2', true]])
    expect(after.allowAll).toBe(true)
    expect(after.asks?.map(a => a.id)).toEqual(['req_3'])
    expect(threadState(after)).toBe('needs_you')
    runner.answerAsk('ws', project.slug, id, 'req_3', 'deny')

    // A later ask in the same run is approved without the person.
    sessions.ask('s1', { requestId: 'req_4', type: 'bash', toolName: 'Bash', command: 'npm run build' })
    await settle()
    expect(sessions.answers.at(-1)).toEqual({ sessionId: 's1', requestId: 'req_4', allowed: true })
    expect(threadState(thread(project.slug, 'Tests'))).toBe('working')

    // Its chat stops (in words: a turn without a word goes on by itself and is still the same run): the next run asks again.
    sessions.end('s1', 'complete', 'Built.')
    await runner.settled()
    expect(thread(project.slug, 'Tests').allowAll).toBeUndefined()
    await runner.sendFromPerson('ws', project.slug, id, 'One more thing')
    sessions.ask('s1', { requestId: 'req_5', type: 'bash', toolName: 'Bash', command: 'npm test' })
    await settle()
    expect(thread(project.slug, 'Tests').asks?.map(a => a.id)).toEqual(['req_5'])
  })

  // A thread delegated a review with new_task; the Reviewer sub-task asks to read a file. Its turn
  // waits on the sub-task, which waits on the person: the thread must show the ask (Needs you), not
  // stay Working with nothing to answer.
  it("shows a sub-task's ask as the thread's own, under Needs you, and answers it in the sub-task's session", async () => {
    const project = await startOne({ approvals: { autoMode: false } })
    sessions.subtasks.set('s1', [{ id: 'child-1', mode: 'Reviewer' }])
    sessions.subtaskAsk('s1', 'child-1', { requestId: 'req_sub', type: 'bash', toolName: 'Bash', command: 'cat src/server.ts', description: 'Read src/server.ts' })
    await settle()
    const asking = thread(project.slug, 'Tests')
    expect(threadState(asking)).toBe('needs_you')
    expect(asking.asks).toEqual([{ id: 'req_sub', at: '2026-11-10T10:00:00.000Z', kind: 'bash', tool: 'Bash', command: 'cat src/server.ts', description: 'Read src/server.ts', sessionId: 'child-1', subtask: 'Reviewer' }])
    // Waiting on the person frees its place, as for its own asks
    await runner.schedule('ws', project.id)
    expect(threadState(thread(project.slug, 'Next'))).toBe('working')

    const answered = runner.answerAsk('ws', project.slug, asking.id, 'req_sub', 'approve')
    expect(sessions.answers).toEqual([{ sessionId: 'child-1', requestId: 'req_sub', allowed: true }])
    expect(answered.asks).toBeUndefined()
    expect(threadState(answered)).toBe('working')
  })

  it("Deny refuses a sub-task's ask in the sub-task's session", async () => {
    const project = await startOne({ approvals: { autoMode: false } })
    sessions.subtasks.set('s1', [{ id: 'child-1', mode: 'Reviewer' }])
    sessions.subtaskAsk('s1', 'child-1', { requestId: 'req_sub', type: 'bash', toolName: 'Bash', command: 'npm test' })
    await settle()
    runner.answerAsk('ws', project.slug, thread(project.slug, 'Tests').id, 'req_sub', 'deny')
    expect(sessions.answers).toEqual([{ sessionId: 'child-1', requestId: 'req_sub', allowed: false }])
    expect(threadState(thread(project.slug, 'Tests'))).toBe('working')
  })

  it("lists its own asks and its sub-tasks' together, oldest first, each answered where it waits", async () => {
    const project = await startOne({ approvals: { autoMode: false } })
    sessions.subtasks.set('s1', [{ id: 'child-1', mode: 'Reviewer' }, { id: 'child-2', mode: 'Tester' }])
    sessions.subtaskAsk('s1', 'child-1', { requestId: 'req_a', type: 'bash', toolName: 'Bash', command: 'git diff', at: '2026-11-10T10:00:01.000Z' })
    sessions.subtaskAsk('s1', 'child-2', { requestId: 'req_b', type: 'bash', toolName: 'Bash', command: 'npm test', at: '2026-11-10T10:00:02.000Z' })
    await settle()
    expect(thread(project.slug, 'Tests').asks!.map(a => [a.id, a.sessionId, a.subtask])).toEqual([['req_a', 'child-1', 'Reviewer'], ['req_b', 'child-2', 'Tester']])

    // Allow for this thread approves both, each in its own sub-task's session, and later ones too
    runner.answerAsk('ws', project.slug, thread(project.slug, 'Tests').id, 'req_a', 'allow_thread')
    expect(sessions.answers).toEqual([
      { sessionId: 'child-1', requestId: 'req_a', allowed: true },
      { sessionId: 'child-2', requestId: 'req_b', allowed: true },
    ])
    sessions.subtaskAsk('s1', 'child-2', { requestId: 'req_c', type: 'bash', toolName: 'Bash', command: 'npm run lint' })
    await settle()
    expect(sessions.answers.at(-1)).toEqual({ sessionId: 'child-2', requestId: 'req_c', allowed: true })
    expect(threadState(thread(project.slug, 'Tests'))).toBe('working')
  })

  it("a sub-task's ask answered in its own chat leaves the thread Working again at its next look", async () => {
    const project = await startOne({ approvals: { autoMode: false } })
    sessions.subtasks.set('s1', [{ id: 'child-1', mode: 'Reviewer' }])
    sessions.subtaskAsk('s1', 'child-1', { requestId: 'req_sub', type: 'bash', toolName: 'Bash', command: 'npm test' })
    await settle()
    expect(threadState(thread(project.slug, 'Tests'))).toBe('needs_you')
    // Answered where the sub-task runs: its prompt closes and the thread hears of it (subtask_ask)
    sessions.api.respondToPermission!('child-1', 'req_sub', true, false)
    sessions.notify('s1')
    await settle()
    expect(thread(project.slug, 'Tests').asks).toBeUndefined()
    expect(threadState(thread(project.slug, 'Tests'))).toBe('working')
    expect(() => runner.answerAsk('ws', project.slug, thread(project.slug, 'Tests').id, 'req_sub', 'approve')).toThrow('This was answered already.')
  })

  it('gives its session the Thread approvals of the project as they are when it starts', async () => {
    await startOne({ approvals: { edits: true, commands: ['npm test'], pushOwnBranch: true } })
    // Not in git: no branch of its own, so no push rule.
    // Threads run in auto mode is on by default: what would ask the person is screened first.
    // #347: with edits, when it was made: its own temp files it deletes without an ask.
    expect(getThreadApprovals('s1')).toEqual({ folder, edits: true, commands: ['npm test'], autoMode: true, since: expect.any(Number) })
  })

  it('lets threads edit files inside their own folder, in auto mode, unless those are turned off', async () => {
    await startOne()
    expect(getThreadApprovals('s1')).toEqual({ folder, edits: true, commands: [], autoMode: true, since: expect.any(Number) })
  })

  it('gives only auto mode while Thread approvals allows nothing else', async () => {
    await startOne({ approvals: { edits: false } })
    expect(getThreadApprovals('s1')).toEqual({ folder, edits: false, commands: [], autoMode: true })
  })

  // Found with a real model (#2305): a workspace was stopped and started, the coordinator wrote to its threads, and all five waited for a person to allow
  // that they delete what they had just downloaded
  it.each(['coordinator', 'person'] as const)('gives them again after a restart, with what the reviewer knows of the person, when the %s writes first', async writes => {
    const project = await startOne({ approvals: { edits: true, commands: ['npm test'] } })
    const { id } = thread(project.slug, 'Tests')
    const given = () => ({ approvals: getThreadApprovals('s1'), task: getThreadReviewRequest('s1')?.task })
    const before = given()
    expect(before).toEqual({ approvals: { folder, edits: true, commands: ['npm test'], autoMode: true, since: expect.any(Number) }, task: 'Do Tests' })
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Tests pass.', asked: 'Do Tests', did: 'Ran npm test', assumed: [], couldNotReach: [], doneWhen: [] } as never)
    sessions.end('s1')
    await runner.settled()

    // The process before is gone, with all that it knew
    forgetThreadSessions()
    sessions.complete.clear()
    runner = newRunner()
    if (writes === 'person') await runner.sendFromPerson('ws', project.id, id, 'Run them again')
    else expect(runner.messageThread('ws', project.id, id, 'Run them again', { sender: 'coordinator' })).toBe('ran')
    await settle()
    expect(threadState(thread(project.slug, 'Tests'))).toBe('working')
    expect(given()).toEqual(before)
    sessions.end('s1')
    await runner.settled()
  })

  it('gives none while Thread approvals allows nothing and auto mode is off', async () => {
    await startOne({ approvals: { edits: false, autoMode: false } })
    expect(getThreadApprovals('s1')).toBeUndefined()
  })
})
