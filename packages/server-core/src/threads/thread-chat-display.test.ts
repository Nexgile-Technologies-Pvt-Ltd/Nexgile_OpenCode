/**
 * What a thread's chat shows, and its "Done when" checklist while it works:
 *
 * - The first thread started for a message in the project chat shows that message (its brief stays
 *   hidden); the other threads started for it show nothing of it.
 * - What the coordinator or another thread tells a thread is sent marked as theirs (`sender`), so
 *   the thread's chat does not show it as the person's words; the person's own words stay theirs.
 * - What the app itself writes to a thread is marked as the app's: no bubble of the person's, and
 *   nothing auto mode takes for their words.
 * - A thread with "Done when" lines that takes `DONE_WHEN_REMIND_AFTER_STEPS` steps without saying
 *   where it is gets one reminder, marked as the app's.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadReportCallbacks, forgetThreadSessions } from '@nexgile/shared/agent'
import { createProject, loadProject, loadProjectById } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadWakeMessage } from '@nexgile/shared/threads/scheduled-tasks'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { doneWhenChangedNote } from '@nexgile/shared/threads/verify'
import type { CreateSessionOptions, SendMessageOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { DONE_WHEN_REMIND_AFTER_STEPS, DONE_WHEN_REMINDER, ThreadRunner, firstThreadFor, type ThreadRunnerSessions } from './runner'
import { ThreadWorktrees } from './worktrees'

const sh = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

interface Sent { message: string; options?: SendMessageOptions }

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent = new Map<string, Sent[]>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly activity = new Map<string, Set<(event?: { type: string; parentToolUseId?: string }) => void>>()
  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    sendMessage: async (sessionId: string, message: string, _a?: unknown, _s?: unknown, options?: SendMessageOptions) => {
      this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), { message, ...(options ? { options } : {}) }])
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: (sessionId: string, listener: (event?: { type: string; parentToolUseId?: string }) => void) => {
      const set = this.activity.get(sessionId) ?? new Set()
      set.add(listener)
      this.activity.set(sessionId, set)
      return () => { set.delete(listener) }
    },
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
  } as unknown as ThreadRunnerSessions
  end(sessionId: string, finalText = 'Done.') {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText })
  }
  step(sessionId: string, event: { type: string; parentToolUseId?: string } = { type: 'tool_start' }) {
    for (const l of [...(this.activity.get(sessionId) ?? [])]) l(event)
  }
  all(sessionId: string): Sent[] {
    return this.sent.get(sessionId) ?? []
  }
}

let dir: string
let repo: string
let root: string
let sessions: FakeSessions
let runner: ThreadRunner

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'thr-chat-')))
  repo = join(dir, 'calc')
  mkdirSync(repo)
  sh(repo, ['init', '-q', '-b', 'main'])
  sh(repo, ['config', 'user.email', 'dev@example.com'])
  sh(repo, ['config', 'user.name', 'Dev'])
  writeFileSync(join(repo, 'README.md'), '# calc\n')
  sh(repo, ['add', '.'])
  sh(repo, ['commit', '-qm', 'init'])
  root = join(dir, 'workspace')
  sessions = new FakeSessions()
  runner = new ThreadRunner(
    {
      sessions: sessions.api,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
      changed: () => {},
      isFolderTrusted: () => true,
      worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
    },
    (_ws, idOrSlug) => {
      const project = loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)
      if (!project) throw new Error(`No project ${idOrSlug}`)
      return project
    },
  )
})

afterEach(() => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

let tick = 0
const add = (slug: string, title: string, over: Partial<ThreadRecord> = {}): ThreadRecord => {
  const th: ThreadRecord = { id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: new Date(Date.parse('2026-11-13T10:00:00Z') + tick++).toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...over }
  updateThreads(root, slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title })
  return th
}
const get = (slug: string, id: string) => readThreadsIndex(root, slug).threads.find(t => t.id === id)!
const ask = (slug: string, text: string, author?: { id: string; name: string }): string => {
  const id = newThreadsId('msg')
  appendProjectChatEntry(root, slug, { id, at: new Date().toISOString(), kind: 'user_message', text, files: [], ...(author ? { author } : {}) })
  return id
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

describe('firstThreadFor', () => {
  it('is the earliest thread made for the same message; a thread with no message is never first', () => {
    const a = { id: 'a', fromEntryId: 'm1', createdAt: '2026-11-13T10:00:00.000Z' }
    const b = { id: 'b', fromEntryId: 'm1', createdAt: '2026-11-13T10:00:00.005Z' }
    const c = { id: 'c', fromEntryId: 'm2', createdAt: '2026-11-13T09:00:00.000Z' }
    const all = [b, a, c]
    expect(firstThreadFor(all, a)).toBe(true)
    expect(firstThreadFor(all, b)).toBe(false)
    expect(firstThreadFor(all, c)).toBe(true)
    expect(firstThreadFor(all, { id: 'd' })).toBe(false)
  })
})

describe('a thread\'s chat', () => {
  it('only the first thread started for a message shows it; every brief stays hidden', async () => {
    const project = createProject(root, { name: 'Calc', workingDirectory: repo })
    const words = 'Please create a scientific calculator with a history.'
    const entry = ask(project.slug, words)
    const fe = add(project.slug, 'Calculator frontend', { fromEntryId: entry })
    const be = add(project.slug, 'Calculator backend', { fromEntryId: entry })
    const other = add(project.slug, 'Add a LICENSE')
    await runner.schedule('ws', project.id)
    await settle()
    const brief = (th: ThreadRecord) => sessions.all(get(project.slug, th.id).sessionId!)[0]!
    expect(brief(fe).options).toEqual({ hidden: true, shownAs: words })
    expect(brief(fe).message).toContain('Do Calculator frontend')
    expect(brief(be).options).toEqual({ hidden: true })
    expect(brief(other).options).toEqual({ hidden: true })
  })

  it('in a shared workspace the message the first thread shows keeps its author, and a message in a thread has its own', async () => {
    const project = createProject(root, { name: 'Calc', workingDirectory: repo })
    const erin = { id: 'user-erin', name: 'Erin' }
    const entry = ask(project.slug, 'Please create a calculator.', erin)
    const fe = add(project.slug, 'Calculator frontend', { fromEntryId: entry })
    const be = add(project.slug, 'Calculator backend', { fromEntryId: entry })
    await runner.schedule('ws', project.id)
    await settle()
    const messages = (th: ThreadRecord) => sessions.all(get(project.slug, th.id).sessionId!)
    expect(messages(fe)[0]!.options).toEqual({ hidden: true, shownAs: 'Please create a calculator.', author: erin })
    expect(messages(be)[0]!.options).toEqual({ hidden: true, actsFor: [erin.id] })
    const eli = { id: 'user-eli', name: 'Eli' }
    await runner.sendFromPerson('ws', project.slug, fe.id, 'With a history', { author: eli })
    await settle()
    expect(messages(fe).at(-1)).toMatchObject({ message: 'With a history', options: { author: eli } })
  })

  it('the coordinator\'s note that a thread now waits for it is marked as the coordinator\'s', async () => {
    const project = createProject(root, { name: 'Calc', workingDirectory: repo })
    const fe = add(project.slug, 'Calculator frontend')
    await runner.schedule('ws', project.id)
    await settle()
    const waiter = add(project.slug, 'Integrate and test', { waitsFor: [fe.id] })
    runner.waitStarted('ws', project.id, waiter)
    await settle()
    const note = sessions.all(get(project.slug, fe.id).sessionId!).at(-1)!
    expect(note.message).toContain(`The thread "Integrate and test" (id ${waiter.id}) now waits for you`)
    expect(note.options).toEqual({ sender: 'coordinator' })
  })

  it('the coordinator\'s follow-up is marked as its own; the person\'s words stay the person\'s', async () => {
    const project = createProject(root, { name: 'Calc', workingDirectory: repo })
    const fe = add(project.slug, 'Calculator frontend')
    await runner.schedule('ws', project.id)
    await settle()
    const session = get(project.slug, fe.id).sessionId!
    expect(runner.messageThread('ws', project.id, fe.id, 'A message from the project\'s coordinator about your work:\nNewest first.', { sender: 'coordinator' })).toBe('steered')
    await settle()
    expect(sessions.all(session).at(-1)!.options).toEqual({ sender: 'coordinator' })
    // A Decision card's answer goes as before (no sender)
    expect(runner.messageThread('ws', project.id, fe.id, 'The person chose: Yes.')).toBe('steered')
    await settle()
    expect(sessions.all(session).at(-1)!.options).toBeUndefined()
    // The person's own words in the pane
    expect(await runner.sendFromPerson('ws', project.id, fe.id, 'Calculator and history side by side.')).toBe('steered')
    await settle()
    expect(sessions.all(session).at(-1)).toEqual({ message: 'Calculator and history side by side.' })
  })

  it('a finished thread run again by the coordinator gets its words marked as the coordinator\'s', async () => {
    const project = createProject(root, { name: 'Calc', workingDirectory: repo })
    // Pinned, so finishing with nothing left does not resolve it by itself
    const fe = add(project.slug, 'Calculator frontend', { pinned: true })
    await runner.schedule('ws', project.id)
    await settle()
    const session = get(project.slug, fe.id).sessionId!
    sessions.end(session, 'Built it.')
    await settle()
    expect(runner.messageThread('ws', project.id, fe.id, 'Also show the newest first.', { sender: 'coordinator' })).toBe('ran')
    await runner.settled()
    await settle()
    expect(sessions.all(session).at(-1)).toEqual({ message: 'Also show the newest first.', options: { sender: 'coordinator' } })
  })

  it('what the app writes to a thread is marked as the app\'s, the person\'s words that waited are not', async () => {
    const project = createProject(root, { name: 'Calc', workingDirectory: repo })
    const fe = add(project.slug, 'Calculator frontend', { pinned: true, doneWhen: ['It adds'] })
    await runner.schedule('ws', project.id)
    await settle()
    const session = get(project.slug, fe.id).sessionId!
    const last = () => sessions.all(session).at(-1)!
    sessions.end(session, 'Built it.')
    await settle()

    // The "Done when" lines were changed while the project was paused: Resume sends the app's note
    await runner.pause('ws', project.id)
    updateThreads(root, project.slug, threads => { threads.find(t => t.id === fe.id)!.pendingNotes = [doneWhenChangedNote(['It subtracts'])] })
    await runner.resume('ws', project.id)
    await runner.settled()
    await settle()
    expect(last()).toEqual({ message: doneWhenChangedNote(['It subtracts']), options: { sender: 'app' } })
    sessions.end(session, 'Built it.')
    await settle()

    // The person wrote while it was paused: their words stay their bubble, the note goes with them
    await runner.pause('ws', project.id)
    updateThreads(root, project.slug, threads => { threads.find(t => t.id === fe.id)!.pendingNotes = [doneWhenChangedNote(['It divides']), 'And show a history'] })
    await runner.resume('ws', project.id)
    await runner.settled()
    await settle()
    expect(last().message).toEndWith('And show a history')
    expect(last().options?.sender).toBeUndefined()
    sessions.end(session, 'Built it.')
    await settle()

    // A script's text, sent with the thread's wake link
    expect(runner.wakeWithNote('ws', project.id, fe.id, threadWakeMessage('build 42 passed'), { sender: 'app' })).toBe('woken')
    await runner.settled()
    await settle()
    expect(last().message).toContain('build 42 passed')
    expect(last().options).toEqual({ sender: 'app' })
  })
})

describe('the "Done when" checklist while a thread works', () => {
  const lines = ['index.html exists', 'sin(30) gives 0.5', 'History shows newest first']

  it('reminds a thread once after its steps say nothing of its lines', async () => {
    const project = createProject(root, { name: 'Calc', workingDirectory: repo })
    const fe = add(project.slug, 'Calculator frontend', { doneWhen: lines })
    await runner.schedule('ws', project.id)
    await settle()
    const session = get(project.slug, fe.id).sessionId!
    for (let i = 0; i < DONE_WHEN_REMIND_AFTER_STEPS - 1; i++) sessions.step(session)
    // A subagent's steps are not the thread's
    sessions.step(session, { type: 'tool_start', parentToolUseId: 'p1' })
    sessions.step(session, { type: 'text_delta' })
    await settle()
    expect(sessions.all(session).some(s => s.message === DONE_WHEN_REMINDER)).toBe(false)
    sessions.step(session)
    await settle()
    expect(sessions.all(session).filter(s => s.message === DONE_WHEN_REMINDER)).toEqual([{ message: DONE_WHEN_REMINDER, options: { sender: 'app' } }])
    for (let i = 0; i < DONE_WHEN_REMIND_AFTER_STEPS * 2; i++) sessions.step(session)
    await settle()
    expect(sessions.all(session).filter(s => s.message === DONE_WHEN_REMINDER)).toHaveLength(1)
  })

  it('does not remind a thread that said where it is, or one with no lines', async () => {
    const project = createProject(root, { name: 'Calc', workingDirectory: repo })
    const fe = add(project.slug, 'Calculator frontend', { doneWhen: lines })
    const plain = add(project.slug, 'Add a LICENSE')
    await runner.schedule('ws', project.id)
    await settle()
    const session = get(project.slug, fe.id).sessionId!
    const said = await getThreadReportCallbacks(session)!.progress!({ working_on: 1 })
    expect(said.message).toContain('working on line 1')
    const other = get(project.slug, plain.id).sessionId!
    for (let i = 0; i < DONE_WHEN_REMIND_AFTER_STEPS + 2; i++) {
      sessions.step(session)
      sessions.step(other)
    }
    await settle()
    expect(sessions.all(session).some(s => s.message === DONE_WHEN_REMINDER)).toBe(false)
    expect(sessions.all(other).some(s => s.message === DONE_WHEN_REMINDER)).toBe(false)
  })
})
