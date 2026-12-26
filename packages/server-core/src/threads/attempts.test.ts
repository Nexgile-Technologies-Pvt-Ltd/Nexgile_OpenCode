/**
 * THR-17 (#158): trying several ways at one task.
 *
 * - "Try this three ways" posts an attempts card with what each attempt runs on and its expected
 *   cost, the total and the basis; nothing starts until the person's Start (or their go in words).
 * - Started, each attempt is a thread in a worktree of its own, on its own profile and effort,
 *   titled "title (attempt N of M)", told to leave its work uncommitted and open no PR.
 * - Side by side reads each attempt's result, its diff since it left its base and its steps;
 *   Keep this one resolves the others.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, loadProjectById } from '@nexgile/shared/projects'
import { readProjectChat, readThreadsIndex, type ProjectChatEntry } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { dailyCapRefusal } from '@nexgile/shared/threads/limits'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import type { ThreadsToolCallbacks } from '@nexgile/session-tools-core'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { sideBySideColumn } from './attempts'
import { ProjectCoordinator, type AttemptModel, type CoordinatorSessions } from './coordinator'
import { ThreadsService } from './service'

type Script = (tools: ThreadsToolCallbacks, wake: string) => Promise<string>

class FakeSessions {
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private n = 0
  script: Script = async () => 'ok'
  tools: (sessionId: string) => ThreadsToolCallbacks = () => { throw new Error('no coordinator') }

  readonly api = {
    createSession: async () => ({ id: `coord-${++this.n}` }) as never,
    getSession: async (id: string) => ({ id, messages: [] }) as never,
    sendMessage: async (sessionId: string, message: string) => {
      let text = ''
      let reason: SessionCompletionEvent['reason'] = 'complete'
      try {
        text = await this.script(this.tools(sessionId), message)
      } catch (error) {
        text = String(error)
        reason = 'error'
      }
      for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason, finalText: text })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
  } as unknown as CoordinatorSessions
}

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** Two profiles: "work" with a known price, "local" with none. */
const MODELS: Record<string, AttemptModel> = {
  work: { connection: 'work', connectionName: 'Work', modelId: 'claude-sonnet-4-6', pricing: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 } },
  local: { connection: 'local', connectionName: 'Local', modelId: 'qwen3' },
}
const attemptModel = (_root: string, profile: string | undefined, named: boolean): AttemptModel => {
  if (profile && MODELS[profile]) return MODELS[profile]!
  if (named) throw new Error(`There is no AI connection (profile) "${profile}". The profiles are: Work, Local.`)
  return MODELS.work!
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let coordinator: ProjectCoordinator
const started: string[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr17-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  git(folder, ['init', '-q', '-b', 'main'])
  git(folder, ['config', 'user.email', 'dev@example.com'])
  git(folder, ['config', 'user.name', 'Dev'])
  writeFileSync(join(folder, 'app.txt'), 'original\n')
  git(folder, ['add', '.'])
  git(folder, ['commit', '-qm', 'init'])
  sessions = new FakeSessions()
  started.length = 0
  coordinator = new ProjectCoordinator(
    {
      sessions: sessions.api,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, defaultIsolation: 'folder' }),
      changed: () => {},
      isFolderTrusted: () => true,
      onThreadStarted: (_ws, _project, thread) => { started.push(thread.title) },
      attemptModel: (_ws, r, profile, named) => attemptModel(r, profile, named),
      usageSamples: () => ({ threads: [], chats: [] }),
    },
    (_ws, idOrSlug) => {
      const project = loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)
      if (!project) throw new Error(`Project not found: ${idOrSlug}`)
      return project
    },
  )
  sessions.tools = (id) => coordinator.toolCallbacksFor(id)!
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const ofKind = <K extends ProjectChatEntry['kind']>(slug: string, kind: K) =>
  readProjectChat(root, slug).filter((e): e is Extract<ProjectChatEntry, { kind: K }> => e.kind === kind)
const threadsOf = (slug: string): ThreadRecord[] => readThreadsIndex(root, slug).threads

describe('the attempts card (THR-17)', () => {
  it('"Try this three ways" shows the card with each cost and starts nothing until Start', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    let toolResult = ''
    let refusedUnknown = ''
    let refusedEarly = ''
    sessions.script = async (tools) => {
      await tools.startAttempts!({ title: 'CSV export', task: 'Add CSV export', attempts: [{ profile: 'nobody' }, { profile: 'work' }] }).catch((e: Error) => { refusedUnknown = e.message })
      const posted = await tools.startAttempts!({
        title: 'Add CSV export',
        task: 'Add a CSV export to the orders page.',
        attempts: [{ profile: 'work', effort: 'high' }, { profile: 'local' }, { effort: 'low' }],
      })
      toolResult = posted.message
      // The coordinator cannot start it before the person has written since the card.
      await tools.startAttempts!({ card_id: posted.cardId }).catch((e: Error) => { refusedEarly = e.message })
      return 'Three attempts are ready: tap Start.'
    }
    const message = coordinator.postMessage('ws', project.slug, 'Try this three ways')
    await coordinator.idle('ws', project.id)

    expect(refusedUnknown).toContain('There is no AI connection (profile) "nobody"')
    expect(refusedEarly).toContain('has not answered the attempts card yet')
    const [card] = ofKind(project.slug, 'attempts_card')
    expect(card).toMatchObject({
      title: 'Add CSV export',
      folder,
      replyTo: message.id,
      basis: { kind: 'typical', count: 0 },
      attempts: [
        { index: 1, connection: 'work', connectionName: 'Work', modelId: 'claude-sonnet-4-6', effort: 'high' },
        { index: 2, connection: 'local', modelId: 'qwen3' },
        { index: 3, connection: 'work', effort: 'low' },
      ],
    })
    // A typical thread at the Work model's prices: 40k in, 12k out, 600k cache reads, 80k cache writes.
    expect(card!.attempts.map(a => a.expectedCostUsd)).toEqual([0.78, undefined, 0.78])
    expect(toolResult).toContain('attempt 2: Local (qwen3): cost not known')
    expect(threadsOf(project.slug)).toEqual([])
    expect(started).toEqual([])

    // The person's Start: one thread per attempt, in a worktree of its own, on its profile and effort.
    const begun = coordinator.cardAction('ws', project.slug, card!.id, { action: 'start_attempts' })
    expect(begun.map(t => t.title)).toEqual(['Add CSV export (attempt 1 of 3)', 'Add CSV export (attempt 2 of 3)', 'Add CSV export (attempt 3 of 3)'])
    const threads = threadsOf(project.slug)
    expect(threads.map(t => t.isolation)).toEqual(['worktree', 'worktree', 'worktree'])
    expect(threads.map(t => t.profile)).toEqual([{ connection: 'work', effort: 'high' }, { connection: 'local' }, { connection: 'work', effort: 'low' }])
    expect(threads.map(t => t.attempt)).toEqual([1, 2, 3].map(index => ({ group: card!.id, index, of: 3 })))
    expect(threads[0]!.task).toContain('Add a CSV export to the orders page.')
    // A task that asks for a commit gets one: told to commit and not to, an attempt stopped to ask which it was.
    expect(threads[0]!.task).toContain('Leave your work uncommitted in your worktree, unless the task above asks for a commit on your branch: then commit it. Do not push or open a pull request')
    expect(ofKind(project.slug, 'thread_card').every(c => c.replyTo === message.id)).toBe(true)
    expect(ofKind(project.slug, 'decision')).toMatchObject([{ cardId: card!.id, action: 'start_attempts', threadIds: threads.map(t => t.id) }])
    expect(() => coordinator.cardAction('ws', project.slug, card!.id, { action: 'start_attempts' })).toThrow('started already')
  })

  it('starts on the person\'s go in words, once; the wake shows the card and what became of it', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    let cardId = ''
    sessions.script = async (tools, wake) => {
      if (!cardId) {
        cardId = (await tools.startAttempts!({ title: 'Faster search', task: 'Make search faster.', attempts: [{ profile: 'work' }, { profile: 'local' }] })).cardId!
        return 'Two attempts are ready.'
      }
      expect(wake).toContain(`your attempts card (id=${cardId}) “Faster search”, waiting for the person to Start`)
      const at = wake.lastIndexOf('entry="')
      const messageId = wake.slice(at + 7, wake.indexOf('"', at + 7))
      const result = await tools.startAttempts!({ card_id: cardId, message_id: messageId })
      expect(result.started).toHaveLength(2)
      // Asked again, it says they started already and starts nothing more.
      expect((await tools.startAttempts!({ card_id: cardId, message_id: messageId })).message).toContain('started already')
      return 'Started both.'
    }
    coordinator.postMessage('ws', project.slug, 'Try two ways to make search faster')
    await coordinator.idle('ws', project.id)
    coordinator.postMessage('ws', project.slug, 'Go ahead')
    await coordinator.idle('ws', project.id)
    expect(threadsOf(project.slug)).toHaveLength(2)
    expect(ofKind(project.slug, 'decision')[0]).toMatchObject({ action: 'start_attempts', text: 'Go ahead' })
  })

  it('THR-17-14: attempts the daily cap would cut short start none, with the reason; a cap with room starts them all', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    let cap = 2
    const made = () => threadsOf(project.slug).length
    coordinator = new ProjectCoordinator(
      {
        sessions: sessions.api,
        settings: () => ({ ...DEFAULT_THREADS_SETTINGS, defaultIsolation: 'folder', dailyCap: cap }),
        changed: () => {},
        isFolderTrusted: () => true,
        attemptModel: (_ws, r, profile, named) => attemptModel(r, profile, named),
        usageSamples: () => ({ threads: [], chats: [] }),
        dailyCapRefusal: () => dailyCapRefusal(cap, made()),
        dailyCapRoom: () => ({ left: cap - made(), cap }),
      },
      (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
    )
    sessions.tools = (id) => coordinator.toolCallbacksFor(id)!
    sessions.script = async (tools) => {
      await tools.startAttempts!({ title: 'Search', task: 'Make search faster.', attempts: [{ profile: 'work' }, { profile: 'local' }, { effort: 'low' }] })
      return 'Ready.'
    }
    coordinator.postMessage('ws', project.slug, 'Try this three ways')
    await coordinator.idle('ws', project.id)
    const [card] = ofKind(project.slug, 'attempts_card')

    // Two places left today, three attempts: none starts, and the reason says why.
    expect(() => coordinator.cardAction('ws', project.slug, card!.id, { action: 'start_attempts' }))
      .toThrow('These 3 attempts would pass the daily cap: only 2 more threads can start today (a cap of 2')
    expect(threadsOf(project.slug)).toEqual([])
    expect(ofKind(project.slug, 'decision')).toEqual([])

    // With the cap raised, the same card starts all three (Queued: Threads at once runs them in turn).
    cap = 10
    const begun = coordinator.cardAction('ws', project.slug, card!.id, { action: 'start_attempts' })
    expect(begun).toHaveLength(3)
    expect(threadsOf(project.slug).map(t => t.attempt?.index)).toEqual([1, 2, 3])
  })

  it('each attempt has the budget the person gave, and one that is no amount is refused', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    let refused = ''
    sessions.script = async (tools) => {
      await tools.startAttempts!({ title: 'Theme', task: 'Add a theme', attempts: [{}, {}], budget: 'a little' }).catch((e: Error) => { refused = e.message })
      return (await tools.startAttempts!({ title: 'Theme', task: 'Add a theme', attempts: [{}, {}], budget: '$0.05' })).message
    }
    coordinator.postMessage('ws', project.slug, 'Two attempts, at most 5 cents each')
    await coordinator.idle('ws', project.id)
    expect(refused).toContain('A budget is an amount in USD')
    const chat = readProjectChat(root, project.slug)
    const card = chat.find(e => e.kind === 'attempts_card')!
    expect(card).toMatchObject({ budgetUsd: 0.05 })
    expect(chat.find(e => e.kind === 'coordinator_message')).toMatchObject({ text: expect.stringContaining('stops at its budget of $0.05') })
    coordinator.cardAction('ws', project.slug, card.id, { action: 'start_attempts' })
    expect(readThreadsIndex(root, project.slug).threads.map(t => t.budget?.usd)).toEqual([0.05, 0.05])
  })

  it('refuses a project whose folder is not in git, and a chat mode', async () => {
    const plain = join(dir, 'plain')
    mkdirSync(plain)
    const project = createProject(root, { name: 'Notes', workingDirectory: plain })
    const refusals: string[] = []
    sessions.script = async (tools) => {
      await tools.startAttempts!({ title: 'A', task: 'B', attempts: [{}, {}] }).catch((e: Error) => { refusals.push(e.message) })
      await tools.startAttempts!({ title: 'A', task: 'B', attempts: [{}] }).catch((e: Error) => { refusals.push(e.message) })
      return 'No.'
    }
    coordinator.postMessage('ws', project.slug, 'Try two ways')
    await coordinator.idle('ws', project.id)
    expect(refusals[0]).toContain('is a plain folder. Attempts need a git folder')
    expect(refusals[1]).toContain('Give 2 to 4 attempts')
    expect(ofKind(project.slug, 'attempts_card')).toEqual([])
  })

  it('estimates from the project\'s threads, and from what threads on the same profile cost', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const sample = (connection: string, costUsd: number, at: number) => ({ at, costUsd, inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheCreationTokens: 0, connection })
    const service = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      onChanged: () => {},
      sessions: sessions.api as never,
      attemptModel,
      usageSamples: () => ({ threads: [sample('local', 0.5, 1), sample('local', 0.7, 2), sample('local', 0.9, 3)], chats: [sample('work', 9, 4)] }),
    })
    sessions.tools = (id) => service.coordinator.toolCallbacksFor(id)!
    sessions.script = async (tools) => {
      await tools.startAttempts!({ title: 'X', task: 'Y', attempts: [{ profile: 'local' }, { profile: 'work' }] })
      return 'ok'
    }
    service.coordinator.postMessage('ws', project.slug, 'Two ways')
    await service.coordinator.idle('ws', project.id)
    const [card] = ofKind(project.slug, 'attempts_card')
    expect(card!.basis).toEqual({ kind: 'threads', count: 3 })
    // Local: the median of what its three threads cost. Work: the threads' typical use at its price.
    expect(card!.attempts.map(a => a.expectedCostUsd)).toEqual([0.7, 0.01])
  })
})

describe('side by side and Keep this one (THR-17)', () => {
  it('Keep this one resolves the other attempts and says so under the kept one', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const service = new ThreadsService({ resolveWorkspaceRoot: () => root, onChanged: () => {}, sessions: sessions.api as never, attemptModel, usageSamples: () => ({ threads: [], chats: [] }) })
    sessions.tools = (id) => service.coordinator.toolCallbacksFor(id)!
    sessions.script = async (tools) => {
      await tools.startAttempts!({ title: 'Theme', task: 'Add a dark theme.', attempts: [{ profile: 'work' }, { profile: 'local' }, {}] })
      return 'ok'
    }
    service.coordinator.postMessage('ws', project.slug, 'Three ways')
    await service.coordinator.idle('ws', project.id)
    const [card] = ofKind(project.slug, 'attempts_card')
    service.coordinator.cardAction('ws', project.slug, card!.id, { action: 'start_attempts' })
    const [first, second, third] = threadsOf(project.slug)

    // The folder is not trusted here, so the attempts wait Queued: their columns say they have not started.
    const columns = await service.compareThreads('ws', project.slug, [first!.id, second!.id, third!.id])
    expect(columns.map(c => c.noDiff)).toEqual(['not_started', 'not_started', 'not_started'])

    await expect(service.keepAttempt('ws', project.slug, 'nope')).rejects.toThrow('Thread not found')
    const kept = await service.keepAttempt('ws', project.slug, second!.id)
    expect(kept.attempt?.keptAt).toBeTruthy()
    const after = threadsOf(project.slug)
    expect(after.find(t => t.id === second!.id)!.resolvedAt).toBeUndefined()
    expect(after.filter(t => t.id !== second!.id).map(t => t.resolvedBy)).toEqual(['person', 'person'])
    const [event] = ofKind(project.slug, 'event').filter(e => e.event === 'attempt_kept')
    expect(event).toMatchObject({ threadId: second!.id, others: 2 })
    await expect(service.keepAttempt('ws', project.slug, first!.id)).rejects.toThrow('is resolved. Reopen it first')
  })

  it('a column shows what the attempt changed since it left its base, new files included', async () => {
    const worktree = join(dir, 'wt')
    git(folder, ['worktree', 'add', '-q', '-b', 'nexgile/thread-1/theme', worktree, 'main'])
    writeFileSync(join(worktree, 'app.txt'), 'dark\n')
    writeFileSync(join(worktree, 'theme.css'), 'body { color: white }\n')
    const thread: ThreadRecord = {
      id: 'thr-1', title: 'Theme (attempt 1 of 2)', task: 'x', createdAt: '2026-11-10T00:00:00Z', folder, isolation: 'worktree',
      worktree, workDir: worktree, branch: 'nexgile/thread-1/theme', base: 'main', sessionId: 's1', waitsFor: [], doneWhen: [], labels: [],
      attempt: { group: 'card', index: 1, of: 2 },
      lastReport: { at: '2026-11-10T00:01:00Z', report: { outcome: 'finished', summary: 'Added a dark theme.', asked: '', did: 'Changed app.txt', assumed: [], couldNotReach: [], doneWhen: [] } },
    } as ThreadRecord
    const column = await sideBySideColumn(thread, [{ id: 'm1', role: 'user', content: 'Add a dark theme.', timestamp: 1 }], 0.42)
    expect(column.report?.summary).toBe('Added a dark theme.')
    expect(column.costUsd).toBe(0.42)
    expect(column.diff?.files).toEqual([{ path: 'app.txt', added: 1, removed: 1 }, { path: 'theme.css', added: 1, removed: 0 }])
    expect(column.diff?.patch).toContain('+dark')
    expect(column.diff?.patch).toContain('+body { color: white }')
    expect(column.steps.length).toBeGreaterThan(0)
    // Its worktree removed (resolved): no diff, and the column says why.
    expect((await sideBySideColumn({ ...thread, worktreeRemovedAt: '2026-11-10T00:02:00Z' }, [])).noDiff).toBe('removed')
    expect((await sideBySideColumn({ ...thread, worktree: undefined, base: undefined, sessionId: 's1' }, [])).noDiff).toBe('in_folder')
  })
})
