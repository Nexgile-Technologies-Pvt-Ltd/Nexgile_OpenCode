/**
 * AUT-3: a task that looks at GitHub by itself (`githubTrigger`) and has the platform listen there too gets one run for an event, whichever way
 * tells it first, also when both do at once and when the program is killed in between.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUTOMATIONS_CONFIG_FILE, AUTOMATIONS_USAGE_FILE } from '@nexgile/shared/automations/constants'
import { addWorkspace, loadStoredConfig, saveConfig } from '@nexgile/shared/config'
import { createProject } from '@nexgile/shared/projects'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads'
import { githubEventMark, markOfGitHubEvent, parsePulls, parsePushes, parseReleases, parseWorkflowRuns, pullEvents, type GitHubEvent, type GitHubEventKind } from '@nexgile/shared/threads/github-events'
import { readThreadsIndex, updateThreads } from '@nexgile/shared/threads/storage'
import type { TaskStart, TaskStartResult } from '@nexgile/shared/threads/task-starts'
import { SessionManager, setSessionRuntimeHooks } from '../sessions/SessionManager'
import { sessionRuntimeHooks } from '../sessions/session-manager/runtime'
import { RAN_ALREADY } from '../sessions/session-manager/task-events'
import { ThreadsService } from './service'

let dir: string
let root: string
let workspaceId: string
let project: ReturnType<typeof createProject>
/** What the chats have on the disk: a program that is started anew finds only this. */
const disk = new Map<string, unknown[]>()
const apps: SessionManager[] = []
const savedHooks = { ...sessionRuntimeHooks }

beforeEach(() => {
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  dir = mkdtempSync(join(tmpdir(), 'aut3-'))
  mkdirSync(join(dir, 'shop'), { recursive: true })
  const workspace = addWorkspace({ name: `aut3-${dir.slice(-6)}`, rootPath: join(dir, 'workspace') })
  workspaceId = workspace.id
  root = workspace.rootPath.replace(/^~(?=$|[\\/])/, homedir())
  project = createProject(root, { name: 'Shop', workingDirectory: join(dir, 'shop') })
  disk.clear()
})
const stop = () => { for (const manager of apps.splice(0)) for (const limits of manager.taskLimitsOf.values()) limits.close() }
afterEach(() => {
  stop()
  setSessionRuntimeHooks({ ...savedHooks, startScheduledThread: savedHooks.startScheduledThread, threadOfStart: null, startKeptIn: null, tellThreadRun: undefined })
  rmSync(dir, { recursive: true, force: true })
})

const write = (over: Record<string, unknown> = {}) =>
  writeFileSync(join(root, AUTOMATIONS_CONFIG_FILE), JSON.stringify({
    automations: { SchedulerTick: [{ id: 'task1', name: 'Look after it', cron: '0 9 * * 1-5', projectId: project.id, limits: { perHour: null, perDay: null, atOnce: null, monthUsd: null, runUsd: null }, actions: [{ type: 'prompt', prompt: 'Look into it.' }], ...over }] },
  }))
const threads = () => readThreadsIndex(root, project.slug).threads
const heard = (): Array<Record<string, unknown>> => {
  const path = join(root, AUTOMATIONS_USAGE_FILE)
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf-8')).tasks.task1?.heard ?? []) : []
}
const finish = (threadId: string) => updateThreads(root, project.slug, list => {
  const th = list.find(t => t.id === threadId)!
  th.sessionId = `chat-of-${threadId}`
  if (!disk.has(th.sessionId)) disk.set(th.sessionId, [])
  th.isolation = 'folder'
  th.running = false
  th.lastReport = { at: new Date().toISOString(), report: { outcome: 'finished', summary: 'done', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } }
})

/** The program with the real service of threads and the real task limits; only the chats of the agent are made up. `kill`: ends it at that place, and says when it was there. */
function app(over: { hold?: () => boolean; beforeRun?: () => Promise<void>; kill?: { at: 'before' | 'after'; armed: boolean; there?: boolean } } = {}) {
  stop()
  const loaded = new Map<string, unknown[]>()
  const load = (id: string) => loaded.get(id) ?? loaded.set(id, [...(disk.get(id) ?? [])]).get(id)!
  let made = disk.size
  const service = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    workspaceRoots: () => [root],
    settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true, defaultIsolation: 'folder' }),
    onChanged: () => {},
    sessions: {
      createSession: async () => {
        const id = `s${++made}`
        disk.set(id, [])
        return { id }
      },
      getSession: async (id: string) => ({ id, messages: load(id) }),
      getSessionSnapshot: (id: string) => ({ id, messages: [], tokenUsage: { costUsd: 0 } }),
      messagesInMemory: (id: string) => loaded.get(id) ?? [],
      sendMessage: async (id: string, content: string) => {
        while (over.hold?.()) await new Promise(r => setTimeout(r, 5))
        load(id).push({ role: 'user', content })
      },
      onSessionComplete: () => () => {},
      onSessionActivity: () => () => {},
    } as never,
  })
  const manager = new SessionManager()
  apps.push(manager)
  let isDead = false
  /** Nothing of a program that was killed goes on, and it writes nothing more. */
  const alive = () => (isDead ? new Promise<never>(() => {}) : undefined)
  Object.assign(manager, { sendEvent: () => {}, waitForSessionsLoaded: async () => { await alive() }, flushSession: async (id: string) => { disk.set(id, [...(loaded.get(id) ?? [])]) } })
  setSessionRuntimeHooks({
    startScheduledThread: async input => {
      await over.beforeRun?.()
      await alive()
      const die = (at: 'before' | 'after') => {
        if (!over.kill?.armed || over.kill.at !== at) return
        over.kill.there = true
        return new Promise<never>(() => {})
      }
      await die('before')
      const started = service.startScheduledRun(input.workspaceId, input.projectId, { ...input, trigger: input.trigger ?? 'schedule' })
      await die('after')
      return started
    },
    threadOfStart: async ({ workspaceId: ws, projectId, taskId, start }) => {
      await alive()
      for (const chat of service.startChats(ws, projectId, taskId)) load(chat)
      return service.startedFor(ws, projectId, taskId, start)
    },
    startKeptIn: ({ workspaceId: ws, projectId, threadId, start }) => service.startKeptIn(ws, projectId, threadId, start),
  })
  return {
    manager,
    kill: () => {
      isDead = true
      for (const { ledger } of manager.taskLimitsOf.values()) Object.assign(ledger, { write: () => { throw new Error('killed') } })
    },
    /** The task's own look saw it. */
    own: (event: GitHubEvent) => manager.runScheduledTask({ workspaceId, taskId: 'task1', trigger: 'github', event }),
    /** The platform tells of it. */
    told: (...list: TaskStart[]): Promise<TaskStartResult[]> => manager.startTasks(workspaceId, list).then(({ results }) => results),
  }
}

const REPO = 'https://github.com/Acme/web'
const pull = (number: number, over: Record<string, unknown> = {}) => ({
  number, html_url: `${REPO}/pull/${number}`, title: `Change ${number}`, body: '', user: { login: 'sam' }, author_association: 'MEMBER', base: { ref: 'main' }, head: { ref: `b${number}`, sha: 'a'.repeat(40) }, state: 'open',
  created_at: '2026-12-31T10:00:00Z', updated_at: '2026-12-31T10:00:00Z', ...over,
})
const NOW = new Date('2026-12-31T10:05:00Z')
const noOwn = { urls: new Set<string>(), branches: new Set<string>() }
const opened = (number: number): GitHubEvent => pullEvents('pr_opened', parsePulls([pull(number)]), undefined, noOwn, NOW)[0]!
const drafted = (number: number, at: string): GitHubEvent => pullEvents('pr_draft', parsePulls([pull(number, { draft: true })]), { [number]: { sha: 'b'.repeat(40), draft: false } }, noOwn, new Date(at))[0]!

let numbers = 0
const start = (mark: string | null, over: Partial<TaskStart> = {}): TaskStart => {
  const number = ++numbers
  return {
    id: `start-${number}`, taskId: 'task1', kind: 'address', number, at: '2026-12-31T10:00:10.000Z', title: 'A pull request', fields: [{ name: 'title', value: 'A pull request' }],
    trigger: { type: 'pr_opened', words: 'a pull request that was opened', ...(mark ? { mark } : {}) }, ...over,
  }
}
const markOf = (event: GitHubEvent): string => markOfGitHubEvent(event)!

describe('the same event in the same words', () => {
  const sha = 'c'.repeat(40)
  const seen: Array<[GitHubEventKind, GitHubEvent, Parameters<typeof githubEventMark>[1]]> = [
    ['pr_opened', opened(12), { url: `${REPO}/pull/12`, number: 12 }],
    ['pr_merged', pullEvents('pr_merged', parsePulls([pull(12, { state: 'closed', merged_at: '2026-12-31T10:01:00Z' })]), undefined, noOwn, NOW)[0]!, { url: `${REPO}/pull/12`, number: 12, commit: sha }],
    ['pr_updated', pullEvents('pr_updated', parsePulls([pull(12, { head: { ref: 'b12', sha } })]), { 12: { sha: 'b'.repeat(40), draft: false } }, noOwn, NOW)[0]!, { url: `${REPO}/pull/12`, number: 12, commit: sha }],
    ['pr_draft', drafted(12, '2026-12-31T10:05:00Z'), { url: `${REPO}/pull/12`, number: 12, commit: sha }],
    ['ci_finished', parseWorkflowRuns({ workflow_runs: [{ id: 77, run_attempt: 2, status: 'completed', conclusion: 'failure', name: 'Tests', head_branch: 'main', html_url: `${REPO}/actions/runs/77` }] })[0]!, { url: `${REPO}/actions/runs/77/attempts/2`, run: '77:2' }],
    ['push', parsePushes([{ id: 5, activity_type: 'push', ref: 'refs/heads/feat/a:b', after: sha, timestamp: '2026-12-31T10:00:00Z' }])[0]!, { branch: 'feat/a:b', commit: sha }],
    ['release_published', parseReleases([{ id: 9, tag_name: 'v1.2', published_at: '2026-12-31T10:00:00Z', html_url: `${REPO}/releases/tag/v1.2` }])[0]!, { url: `${REPO.toLowerCase()}/releases/tag/v1.2`, tag: 'v1.2' }],
  ]
  for (const [kind, event, identity] of seen) {
    it(kind, () => {
      const mark = githubEventMark(kind, identity)
      expect(mark).toBeString()
      expect(markOfGitHubEvent(event)).toBe(mark)
    })
  }

  it('tells one repository, number, commit and attempt from another one', () => {
    const base = { url: `${REPO}/pull/12`, number: 12, commit: sha }
    const all = [
      githubEventMark('pr_updated', base), githubEventMark('pr_updated', { ...base, number: 1 }), githubEventMark('pr_updated', { ...base, commit: 'd'.repeat(40) }), githubEventMark('pr_updated', { ...base, url: `${REPO}-api/pull/12` }),
      githubEventMark('pr_opened', base), githubEventMark('pr_opened', { ...base, url: 'https://github.example/acme/web/pull/12' }), githubEventMark('ci_finished', { run: '7:1' }), githubEventMark('ci_finished', { run: '7:2' }),
    ]
    expect(all).not.toContain(null)
    expect(new Set(all).size).toBe(all.length)
  })

  it('says nothing where it cannot be known: a check of an app, no address, a name without end', () => {
    expect(githubEventMark('ci_finished', { run: 'check:77' })).toBeNull()
    expect(githubEventMark('pr_opened', { url: 'no address', number: 1 })).toBeNull()
    expect(githubEventMark('pr_opened', { url: `${REPO}/pull/1`, number: NaN })).toBeNull()
    expect(githubEventMark('push', { branch: 'x'.repeat(600), commit: sha })).toBeNull()
  })
})

describe('an event that both ways tell of', () => {
  it('runs once when the task saw it first', async () => {
    write()
    const { own, told } = app()
    const { threadId } = await own(opened(1))
    const first = start(markOf(opened(1)))
    expect(await told(first)).toEqual([{ id: first.id, state: 'skipped', reason: RAN_ALREADY.own }])
    // the platform did not hear the answer
    expect(await told(first)).toEqual([{ id: first.id, state: 'skipped', reason: RAN_ALREADY.own }])
    expect(threads().map(th => th.id)).toEqual([threadId!])
  })

  it('runs once when the platform told it first', async () => {
    write()
    const { own, told } = app()
    const [result] = await told(start(markOf(opened(1))))
    expect(result).toMatchObject({ state: 'started' })
    expect(await own(opened(1))).toEqual({ skipped: RAN_ALREADY.platform })
    expect(threads()).toHaveLength(1)
  })

  it('runs for each when they are two events, of one task or of two', async () => {
    write()
    const { own, told } = app()
    await own(opened(1))
    await told(start(markOf(opened(2))), start(null))
    expect(threads()).toHaveLength(3)
    expect(await own(opened(2))).toEqual({ skipped: RAN_ALREADY.platform })
  })

  it('runs as often as it happened: a pull request that became a draft twice', async () => {
    write()
    const { own, told } = app()
    const [a, b] = [drafted(1, '2026-12-31T10:05:00Z'), { ...drafted(1, '2026-12-31T11:05:00Z'), key: `pr_draft:1:${'e'.repeat(40)}` }]
    expect(markOf(a)).toBe(markOf(b))
    expect((await own(a)).threadId).toBeString()
    expect(await told(start(markOf(a)))).toMatchObject([{ state: 'skipped' }])
    expect(await told(start(markOf(b)))).toMatchObject([{ state: 'started' }])
    expect((await own(b)).skipped).toBe(RAN_ALREADY.platform)
    expect(threads()).toHaveLength(2)
  })

  it('runs again when a person starts the task again from it', async () => {
    write()
    const { own, told } = app()
    await own(opened(1))
    expect(await told(start(markOf(opened(1)), { againBy: 'Sam' }))).toMatchObject([{ state: 'started' }])
  })

  it('runs once when both tell it at the same moment, twenty times', async () => {
    write()
    const { own, told } = app({ beforeRun: () => new Promise(r => setTimeout(r, Math.random() * 6)) })
    const both = Array.from({ length: 20 }, (_, i) => opened(i + 1))
    const [runs, results] = await Promise.all([Promise.all(both.map(event => own(event))), Promise.all(both.map(event => told(start(markOf(event)))))])
    expect(threads()).toHaveLength(20)
    both.forEach((_, i) => expect([runs[i]!.threadId !== undefined, results[i]![0]!.state === 'started'].filter(Boolean)).toHaveLength(1))
  })

  it('starts on the other way when the first one could not', async () => {
    write()
    let isBroken = true
    const { own, told } = app({ beforeRun: async () => { if (isBroken) throw new Error('no room on the disk') } })
    await expect(own(opened(1))).rejects.toThrow('no room on the disk')
    isBroken = false
    expect(await told(start(markOf(opened(1))))).toMatchObject([{ state: 'started' }])
    expect(threads()).toHaveLength(1)
  })

  it('that waits for the limit of the task runs once when there is room', async () => {
    write({ limits: { perHour: null, perDay: null, atOnce: 1, monthUsd: null, runUsd: null } })
    const { manager, own, told } = app()
    const { threadId } = await own(opened(1))
    expect(await own(opened(2))).toMatchObject({ limit: { waits: true } })
    const second = start(markOf(opened(2)))
    expect((await manager.startTasks(workspaceId, [second])).held).toHaveLength(1)
    finish(threadId!)
    for (const { ledger } of manager.taskLimitsOf.values()) ledger.look()
    for (let i = 0; i < 100 && threads().length < 2; i++) await new Promise(r => setTimeout(r, 20))
    for (const th of threads()) finish(th.id)
    expect(await told(second)).toMatchObject([{ state: 'skipped', reason: RAN_ALREADY.own }])
    expect(threads()).toHaveLength(2)
  })
})

describe('a task whose runs go on in one thread', () => {
  it('tells its thread of an event once', async () => {
    write({ runMode: 'inside_thread' })
    let isHeld = false
    const { own, told } = app({ hold: () => isHeld })
    const { threadId } = await own(opened(1))
    finish(threadId!)
    const chat = () => (disk.get(`chat-of-${threadId}`) ?? []) as Array<{ content: string }>
    isHeld = true
    const second = start(markOf(opened(2)))
    const first = told(second)
    for (let i = 0; i < 200 && !heard().some(h => h.id === second.id); i++) await new Promise(r => setTimeout(r, 5))
    await new Promise(r => setTimeout(r, 50))
    // its thread did not take it yet, and the platform tells it until it has
    expect(await own(opened(2))).toEqual({ skipped: RAN_ALREADY.platform })
    isHeld = false
    expect(await first).toMatchObject([{ state: 'started', continued: true }])
    expect(threads()).toHaveLength(1)
    expect(chat()).toHaveLength(1)
    expect(await own(opened(3))).toMatchObject({ threadId, continued: true })
    expect(await told(start(markOf(opened(3))))).toMatchObject([{ state: 'skipped', reason: RAN_ALREADY.own }])
  })
})

describe('a program that is killed', () => {
  for (const way of ['own', 'platform'] as const) {
    it(`before the run of the ${way} way began: the other way starts it`, async () => {
      write()
      const kill = { at: 'before' as const, armed: true, there: false }
      const dead = app({ kill })
      void (way === 'own' ? dead.own(opened(1)) : dead.told(start(markOf(opened(1)))))
      // the next program takes the place of its hooks: not before it stopped at its own
      for (let i = 0; i < 1_000 && !kill.there; i++) await new Promise(r => setTimeout(r, 5))
      expect(heard()).toHaveLength(1)
      const { own, told } = app()
      if (way === 'own') expect(await told(start(markOf(opened(1))))).toMatchObject([{ state: 'started' }])
      else expect((await own(opened(1))).threadId).toBeString()
      expect(threads()).toHaveLength(1)
    })

    it(`after the run of the ${way} way began: the other way finds it`, async () => {
      write()
      const kill = { at: 'after' as const, armed: true }
      const dead = app({ kill })
      const first = start(markOf(opened(1)))
      void (way === 'own' ? dead.own(opened(1)) : dead.told(first))
      for (let i = 0; i < 200 && threads().length === 0; i++) await new Promise(r => setTimeout(r, 5))
      expect(heard()).toHaveLength(1)
      expect(heard()[0]).not.toHaveProperty('ran')
      const { own, told } = app()
      if (way === 'own') expect(await told(start(markOf(opened(1))))).toMatchObject([{ state: 'skipped', reason: RAN_ALREADY.own }])
      else {
        expect(await own(opened(1))).toEqual({ skipped: RAN_ALREADY.platform })
        // and the platform, which got no answer, hears of the run
        expect(await told(first)).toMatchObject([{ state: 'started', repeated: true }])
      }
      expect(threads()).toHaveLength(1)
    })
  }

  it('before its thread had the event: the platform brings it there', async () => {
    write({ runMode: 'inside_thread' })
    let isHeld = false
    const dead = app({ hold: () => isHeld })
    const { threadId } = await dead.own(opened(1))
    finish(threadId!)
    isHeld = true
    expect(await dead.own(opened(2))).toMatchObject({ threadId, continued: true })
    // what a kill between the mark on the thread and its words leaves behind
    updateThreads(root, project.slug, list => { delete list[0]!.pendingNotes })
    const { told } = app()
    expect(await told(start(markOf(opened(2))))).toMatchObject([{ state: 'started', threadId, continued: true }])
    expect(threads()).toHaveLength(1)
  })

  it('at any place while both ways tell of it, thirty times: one run each time', async () => {
    write()
    const places = ['before', 'after', 'never'] as const
    for (let n = 1; n <= 30; n++) {
      const event = opened(n)
      const first = start(markOf(event))
      const own = n % 3 !== 0
      const dead = app({ beforeRun: () => new Promise(r => setTimeout(r, Math.random() * 4)), kill: { at: places[n % 2 === 0 ? 0 : 1]!, armed: n % 5 !== 0 } })
      if (own) void dead.own(event).catch(() => {})
      void dead.told(first).catch(() => {})
      await new Promise(r => setTimeout(r, 2 + Math.random() * 12))
      dead.kill()
      const next = app()
      // the platform tells it until it hears an answer; the task's own look goes over what it began with
      const again = await Promise.all([next.told(first), ...(own ? [] : [next.own(event)])])
      expect(again[0]).toMatchObject([{ id: first.id }])
      expect(['started', 'skipped']).toContain((again[0] as TaskStartResult[])[0]!.state)
      expect(threads().filter(th => th.task.includes(`"#${n}"`) || th.title.endsWith(`#${n}`) || th.scheduled?.start?.id === first.id)).toHaveLength(1)
      expect(threads()).toHaveLength(n)
    }
  })
})
