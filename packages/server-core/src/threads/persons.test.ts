/**
 * For whom a thread works where several people share the workspace (CWK-1): the person whose message it was started for, also in
 * what the coordinator and other threads tell it (`SendMessageOptions.actsFor`). On the desktop nobody is named.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions, getThreadReportCallbacks } from '@nexgile/shared/agent'
import { createProject, loadProject, loadProjectById } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { CreateSessionOptions, SendMessageOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ProjectCoordinator, type CoordinatorSessions } from './coordinator'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { ThreadWorktrees } from './worktrees'

const erin = { id: 'user-erin', name: 'Erin' }
const eli = { id: 'user-eli', name: 'Eli' }

/** The session manager's part: who a session works for is whom it was last written for, as turn-persons.ts has it. */
class Sessions {
  readonly created: Array<{ id: string; worksFor?: string }> = []
  readonly sent: Array<{ sessionId: string; message: string; options?: SendMessageOptions }> = []
  readonly persons = new Map<string, readonly string[]>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  /** What the coordinator's agent does in its turn. */
  onTurn: ((sessionId: string) => Promise<void>) | undefined
  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions, internal?: { worksFor?: string }) => {
      const id = `${options?.hidden ? 'coordinator' : 'thread'}-${this.created.length + 1}`
      this.created.push({ id, ...(internal?.worksFor ? { worksFor: internal.worksFor } : {}) })
      return { id } as never
    },
    getSession: async (id: string) => ({ id }) as never,
    sendMessage: async (sessionId: string, message: string, _a?: unknown, _s?: unknown, options?: SendMessageOptions) => {
      this.sent.push({ sessionId, message, ...(options ? { options } : {}) })
      if (!sessionId.startsWith('coordinator')) return
      await this.onTurn?.(sessionId)
      this.end(sessionId, 'NO_REPLY')
    },
    personsOf: (id: string) => this.persons.get(id) ?? [],
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
  } as unknown as ThreadRunnerSessions & CoordinatorSessions
  end(sessionId: string, finalText = 'Done.') {
    for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason: 'complete', finalText })
  }
  last(sessionId: string) {
    return this.sent.findLast(s => s.sessionId === sessionId)
  }
}

describe('for whom a thread works', () => {
  let dir: string
  let root: string
  let slug: string
  let projectId: string
  let sessions: Sessions
  let runner: ThreadRunner
  let coordinator: ProjectCoordinator
  let tick = 0

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'thr-persons-')))
    const repo = join(dir, 'shop')
    mkdirSync(repo)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'dev@example.test')
    git('config', 'user.name', 'Dev')
    writeFileSync(join(repo, 'README.md'), '# shop\n')
    git('add', '.')
    git('commit', '-qm', 'init')
    root = join(dir, 'workspace')
    ;({ slug, id: projectId } = createProject(root, { name: 'Shop', workingDirectory: repo }))
    const resolve = (_ws: string, idOrSlug: string) => (loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug))!
    sessions = new Sessions()
    runner = new ThreadRunner({
      sessions: sessions.api, settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 4 }), changed: () => {}, isFolderTrusted: () => true,
      worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'hooks') }),
    }, resolve)
    coordinator = new ProjectCoordinator({
      sessions: sessions.api, settings: () => DEFAULT_THREADS_SETTINGS, changed: () => {}, isFolderTrusted: () => true,
      messageThread: (ws, project, threadId, text, options) => runner.messageThread(ws, project.config.id, threadId, text, options),
    }, resolve)
  })
  afterEach(() => {
    forgetThreadSessions()
    rmSync(dir, { recursive: true, force: true })
  })

  const settle = () => new Promise(resolve => setTimeout(resolve, 30))
  const ask = (text: string, author?: typeof erin): string => {
    const id = newThreadsId('msg')
    appendProjectChatEntry(root, slug, { id, at: new Date().toISOString(), kind: 'user_message', text, files: [], ...(author ? { author } : {}) })
    return id
  }
  /** Adds a thread and starts it; its session works for whom its first message is. */
  async function start(title: string, over: Partial<ThreadRecord> = {}): Promise<{ id: string; session: string }> {
    const at = new Date(Date.parse('2026-11-13T10:00:00Z') + tick++).toISOString()
    const thread: ThreadRecord = { id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: at, folder: join(dir, 'shop'), isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...over }
    updateThreads(root, slug, threads => { threads.push(thread) })
    appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at, kind: 'thread_card', threadId: thread.id, title })
    await runner.schedule('ws', projectId)
    await settle()
    const session = readThreadsIndex(root, slug).threads.find(t => t.id === thread.id)!.sessionId!
    const first = sessions.last(session)!.options
    const person = first?.author?.id ?? first?.actsFor?.[0]
    if (person) sessions.persons.set(session, [person])
    return { id: thread.id, session }
  }
  /** The coordinator's turn: `message_thread` for one thread, as its agent would call it. */
  function coordinatorWrites(threadId: string, input: Record<string, unknown> = {}) {
    sessions.onTurn = async sessionId => {
      sessions.onTurn = undefined
      const binding = (coordinator as unknown as { bindings: Map<string, unknown> }).bindings.get(sessionId)
      await (coordinator as unknown as { messageThreadTool(b: unknown, i: unknown): Promise<unknown> }).messageThreadTool(binding, { thread_id: threadId, message: `Look at the coupons too (${tick++}).`, ...input })
    }
  }

  it('is whoever wrote the message it was started for, and nobody when it was started for none', async () => {
    const entry = ask('Build SHOP-2 and SHOP-3', erin)
    const one = await start('Old baskets', { fromEntryId: entry })
    const two = await start('Coupons', { fromEntryId: entry })
    const three = await start('Tidy up')
    expect(sessions.created).toEqual([{ id: one.session, worksFor: erin.id }, { id: two.session, worksFor: erin.id }, { id: three.session }])
    expect(sessions.last(two.session)!.options).toEqual({ hidden: true, actsFor: [erin.id] })
    expect(sessions.last(three.session)!.options).toEqual({ hidden: true })
  })

  it('is the person of the thread that asked for it', async () => {
    const asking = await start('Old baskets', { fromEntryId: ask('Build SHOP-2', erin) })
    const other = await start('Lint', { askedBy: { threadId: asking.id, personWords: 'Set up a lint workflow.' } })
    expect(sessions.created.at(-1)).toEqual({ id: other.session, worksFor: erin.id })
  })

  it('the coordinator writes to it for the person it answers', async () => {
    const one = await start('Old baskets', { fromEntryId: ask('Build SHOP-2', erin) })
    coordinatorWrites(one.id)
    const said = coordinator.postMessage('ws', slug, 'And the coupons?', [], undefined, eli)
    await settle()
    expect(sessions.last(one.session)!.options).toEqual({ sender: 'coordinator', actsFor: [eli.id] })
    // Naming the message whose words it passes on is the same, whoever woke it
    coordinatorWrites(one.id, { message_id: said.id })
    coordinator.postMessage('ws', slug, 'Please go on.', [], undefined, erin)
    await settle()
    expect(sessions.last(one.session)!.options).toEqual({ sender: 'coordinator', actsFor: [eli.id] })
  })

  it('and names nobody when it does not know who is behind it (the desktop)', async () => {
    const one = await start('Old baskets')
    coordinatorWrites(one.id)
    coordinator.postMessage('ws', slug, 'And the coupons?')
    await settle()
    expect(sessions.last(one.session)!.options).toEqual({ sender: 'coordinator' })
  })

  it('another thread writes to it for its own person', async () => {
    const one = await start('Old baskets', { fromEntryId: ask('Build SHOP-2', erin) })
    const two = await start('Coupons', { fromEntryId: ask('Build SHOP-3', eli) })
    updateThreads(root, slug, threads => { threads.find(t => t.id === two.id)!.waitsFor = [one.id] })
    await getThreadReportCallbacks(two.session)!.message!({ to: one.id, message: 'Which table holds the baskets?' })
    await settle()
    expect(sessions.last(one.session)).toMatchObject({ message: expect.stringContaining('Which table'), options: { sender: 'thread', actsFor: [eli.id] } })
  })

  it('a note of the app about its own work stays for the person it works for', async () => {
    const one = await start('Old baskets', { fromEntryId: ask('Build SHOP-2', erin) })
    const waiter: ThreadRecord = { id: newThreadsId('thr'), title: 'Integrate', task: 'Integrate', createdAt: new Date().toISOString(), folder: join(dir, 'shop'), isolation: 'worktree', waitsFor: [one.id], doneWhen: [], labels: [] }
    updateThreads(root, slug, threads => { threads.push(waiter) })
    runner.waitStarted('ws', projectId, waiter)
    await settle()
    expect(sessions.last(one.session)!.options).toEqual({ sender: 'coordinator', actsFor: [erin.id] })
  })
})
