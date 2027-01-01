/**
 * Workspaces with workstreams, for the tests of a workstream that lives in a channel (AUT-8): the real part of the workspace
 * (`packages/server-core/src/threads/channel-workstreams.ts`, and the coordinator of its project chat) on files of its own, behind the made-up runner of
 * `threads-world.ts`. Only the AI model is made up: `answers` are what the coordinator says next, and `read` is what it was given.
 *
 * What the workspace tells is checked against the schema of its event, like what a runner sends, and handed to the sinks of the platform by `news`.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import { createProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readProjectChat, updateThreads, updateThreadsIndex } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { GoalFile } from '@nexgile/shared/threads/goals'
import type { WorkstreamAnswer, WorkstreamCall, WorkstreamNews } from '@nexgile/shared/threads/outside-workstream'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { RunnerEventSinks } from '../../src/modules/runners/event-sinks.ts'
import type { ThreadsWorld } from './threads-world.ts'

interface Channels {
  call(workspaceId: string, raw: unknown): Promise<WorkstreamAnswer>
  changed(workspaceId: string, projectId: string): void
  hasNothingToSay(workspaceId: string, projectId: string, entry: unknown): void
  dispose(): void
}
interface Coordinator {
  postMessage(workspaceId: string, slug: string, text: string, files: unknown[], options: undefined, author: { id: string; name: string }): unknown
}
type Listener = (event: { sessionId: string; workspaceId: string; reason: 'complete' | 'error'; finalText?: string }) => void
/** Its own type check is that of `packages/server-core`: here its shape is enough. */
const part = async <T>(name: string): Promise<T> => (await import(new URL(`../../../../packages/server-core/src/threads/${name}.ts`, import.meta.url).href)) as T

interface Timer {
  run: () => void
  at: number
}
/** What is due so soon happens at once. */
const SOON_MS = 5_000

export interface Workstream {
  workspaceId: string
  projectId: string
  slug: string
  root: string
}
export interface WorkstreamWorkspaces {
  /** What the coordinators read, turn by turn, and what they answer next: words, or an error of their AI model. Without one they say nothing. */
  read: string[]
  answers: Array<string | Error>
  /** What went to threads of workstreams. */
  toThreads: Array<{ threadId: string; text: string; by: string; from: string }>
  /** The calls that came, and what makes a workspace not answer. */
  calls: Array<{ workspaceId: string; call: WorkstreamCall; by: unknown; wake: boolean }>
  away: Error | null
  /** What a workstream cost so far, in USD. */
  spent: number
  workstream(workspaceId: string, name: string): Workstream
  /** Puts a thread there, or changes it. */
  thread(of: Workstream, thread: Partial<ThreadRecord> & { id: string }): void
  finished(of: Workstream, id: string, summary: string, more?: Partial<ThreadRecord>, question?: { text: string; suggestions: string[] }): void
  goal(of: Workstream, change: { title?: string; unit?: string; target?: number; value?: number; report?: string; isOver?: boolean }): Promise<void>
  /** Something that comes into its chat by itself, such as a card. */
  entry(of: Workstream, entry: Record<string, unknown> & { kind: string }): string
  /** Somebody writes in the app. */
  inApp(of: Workstream, text: string, by: { id: string; name: string }): void
  chat(of: Workstream): ProjectChatEntry[]
  archive(of: Workstream): void
  /** What the workspaces have to tell arrives at the platform; `lost`: it gets lost. */
  news(o?: { lost?: boolean }): Promise<WorkstreamNews[]>
  /** They stop and start again: what they remember is what stands in their files. */
  restart(): void
  close(): void
}

export async function workstreamWorkspaces(T: ThreadsWorld): Promise<WorkstreamWorkspaces> {
  const [{ ChannelWorkstreams }, { ProjectCoordinator }, { ThreadTakesNoWords }, goals] = await Promise.all([
    part<{ ChannelWorkstreams: new (deps: object) => Channels }>('channel-workstreams'), part<{ ProjectCoordinator: new (host: object, resolve: (workspaceId: string, id: string) => unknown) => Coordinator }>('coordinator'),
    part<{ ThreadTakesNoWords: new (code: string, message: string) => Error }>('runner'),
    part<{ writeNewGoal(root: string, slug: string, file: GoalFile): GoalFile; updateGoal(root: string, slug: string, id: string, change: (file: GoalFile) => void): GoalFile | null; readGoal(root: string, slug: string): GoalFile | null }>('goal-store'),
  ])
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aut8-platform-')))
  const now = (): number => T.w.clock.now
  const iso = (): string => new Date(now()).toISOString()
  const rootOf = (workspaceId: string): string => join(dir, workspaceId)
  const told: Array<{ workspaceId: string; projectId: string; news: WorkstreamNews }> = []
  const timers = new Set<Timer>()
  let sessions = 0
  let listeners = new Set<Listener>()
  let coordinator: Coordinator
  let channels: Channels
  const all: Workstream[] = []

  const world: WorkstreamWorkspaces = {
    read: [], answers: [], toThreads: [], calls: [], away: null, spent: 1.5,
    workstream(workspaceId, name) {
      const root = rootOf(workspaceId)
      mkdirSync(join(dir, 'shop'), { recursive: true })
      const { id: projectId, slug } = createProject(root, { name, workingDirectory: join(dir, 'shop') })
      const made = { workspaceId, projectId, slug, root }
      all.push(made)
      return made
    },
    thread({ workspaceId, projectId, slug, root }, thread) {
      updateThreads(root, slug, (threads) => {
        const there = threads.find(({ id }) => id === thread.id)
        if (there) Object.assign(there, thread)
        else {
          threads.push({
            title: thread.id, task: thread.id, folder: join(dir, 'shop'), isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], createdAt: iso(), startedBy: 'coordinator', budget: { usd: 5, base: 5, spentUsd: 0.4 }, prLookedUpAt: iso(), ...thread,
          } as unknown as ThreadRecord)
        }
      })
      channels.changed(workspaceId, projectId)
    },
    finished(of, id, summary, more = {}, question) {
      world.thread(of, { id, running: undefined, asks: undefined, prLookedUpAt: iso(), lastReport: { at: iso(), report: { outcome: question ? 'blocked' : 'finished', ...(question ? { question } : {}), summary, asked: '', did: summary, assumed: [], couldNotReach: [], doneWhen: [] } }, ...more } as unknown as Partial<ThreadRecord> & { id: string })
    },
    async goal({ workspaceId, projectId, slug, root }, { title = 'Builds under ten minutes', unit = 'minutes', target = 10, value, report, isOver }) {
      const file = goals.readGoal(root, slug) ?? goals.writeNewGoal(root, slug, {
        version: 1, values: [], rounds: [], tries: [], stepUsd: 0,
        goal: {
          id: newThreadsId('goal'), title, state: 'active', way: 'under', target, unit, measure: { kind: 'command', command: './time-build' }, guards: [], every: 'day', at: '08:00', timeZone: 'Europe/London', weeklyUsd: 20, setAt: iso(),
          setBy: { id: 'user-olivia', name: 'Olivia Owner' }, version: 1, stillSince: 0,
        },
      } as unknown as GoalFile)
      goals.updateGoal(root, slug, file.goal.id, (goal) => {
        const id = newThreadsId('val')
        const n = goal.rounds.length + 1
        if (value !== undefined) goal.values.push({ id, at: iso(), commit: `c${n}`, value, measured: './time-build', round: n })
        if (value !== undefined || report !== undefined) goal.rounds.push({ n, at: iso(), state: 'done', usd: 0, ...(value === undefined ? {} : { value: id }), ...(report === undefined ? {} : { report }) })
        if (isOver) Object.assign(goal.goal, { state: 'over', over: { at: iso(), why: 'reached' } })
      })
      channels.changed(workspaceId, projectId)
    },
    entry({ workspaceId, projectId, slug, root }, entry) {
      const id = newThreadsId('msg')
      appendProjectChatEntry(root, slug, { id, at: iso(), ...entry } as unknown as ProjectChatEntry)
      channels.changed(workspaceId, projectId)
      return id
    },
    inApp: ({ workspaceId, slug }, text, by) => void coordinator.postMessage(workspaceId, slug, text, [], undefined, by),
    chat: ({ slug, root }) => readProjectChat(root, slug),
    archive({ workspaceId, projectId, slug, root }) {
      updateProject(root, slug, { archivedAt: now() })
      channels.changed(workspaceId, projectId)
    },
    async news({ lost = false } = {}) {
      const heard: WorkstreamNews[] = []
      for (let quiet = 0; quiet < 3; ) {
        const due = [...timers].filter(({ at }) => at <= now() + SOON_MS)
        for (const timer of due) {
          timers.delete(timer)
          T.w.clock.now = Math.max(T.w.clock.now, timer.at)
          timer.run()
        }
        await new Promise((resolve) => setTimeout(resolve, 5))
        quiet = due.length === 0 && told.length === 0 ? quiet + 1 : 0
        const [one] = told
        if (one === undefined) continue
        told.shift()
        heard.push(one.news)
        if (lost) continue
        const data = RUNNER_EVENT_TYPES['workstream.news'].parse({ projectId: one.projectId, news: JSON.parse(JSON.stringify(one.news)) }) as Record<string, unknown>
        for (const sink of new RunnerEventSinks().for('workstream.news')) {
          await T.w.t.db.withOrg(T.A, (tx) => sink({ id: Bun.randomUUIDv7(), type: 'workstream.news', at: iso(), data }, { orgId: T.A, workspaceId: one.workspaceId, runnerInstanceId: 'runner-instance-1', tx }))
        }
      }
      return heard
    },
    restart() {
      channels.dispose()
      start()
      for (const { workspaceId, projectId } of all) channels.changed(workspaceId, projectId)
    },
    close() {
      channels.dispose()
      rmSync(dir, { recursive: true, force: true })
    },
  }

  function start(): void {
    listeners = new Set()
    const ends = (event: Parameters<Listener>[0]): void => [...listeners].forEach((listener) => listener(event))
    coordinator = new ProjectCoordinator(
      {
        sessions: {
          createSession: () => Promise.resolve({ id: `coordinator-${++sessions}` }),
          getSession: (id: string) => Promise.resolve({ id }),
          sendMessage(sessionId: string, message: string) {
            world.read.push(message)
            const answer = world.answers.shift() ?? 'NO_REPLY'
            ends(answer instanceof Error ? { sessionId, workspaceId: 'ws', reason: 'error' } : { sessionId, workspaceId: 'ws', reason: 'complete', finalText: answer })
            return Promise.resolve()
          },
          personsOf: () => [],
          onSessionComplete(listener: Listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
          onSessionActivity: () => () => undefined,
          cancelProcessing: () => Promise.resolve(),
          isWaitingForPerson: () => false,
        },
        settings: () => DEFAULT_THREADS_SETTINGS,
        changed: (workspaceId: string, projectId: string) => channels.changed(workspaceId, projectId),
        nothingToSay: (workspaceId: string, projectId: string, entry: unknown) => channels.hasNothingToSay(workspaceId, projectId, entry),
        isFolderTrusted: () => true,
      },
      (workspaceId, id) => all.filter((one) => one.workspaceId === workspaceId && (one.projectId === id || one.slug === id)).map((one) => loadProjectById(one.root, one.projectId))[0],
    )
    const paused = async (workspaceId: string, projectId: string, on: boolean): Promise<void> => {
      const of = all.find((one) => one.workspaceId === workspaceId && one.projectId === projectId)!
      await updateThreadsIndex(of.root, of.slug, (index) => void Object.assign(index, { paused: on ? { at: iso() } : undefined }))
      channels.changed(workspaceId, projectId)
    }
    channels = new ChannelWorkstreams({
      root: rootOf,
      threadsOn: () => true,
      switchedOff: () => false,
      coordinator: () => coordinator,
      runner: () => ({
        sendFromPerson(workspaceId: string, projectId: string, threadId: string, text: string, options: { author: { name: string }; outside: { from: string } }) {
          const of = all.find((one) => one.workspaceId === workspaceId && one.projectId === projectId)!
          let isThere = false
          updateThreads(of.root, of.slug, (threads) => {
            const thread = threads.find(({ id }) => id === threadId)
            isThere = thread !== undefined
            if (thread) Object.assign(thread, { running: true, asks: undefined, stopped: undefined, lastReport: undefined, needsYou: undefined })
          })
          if (!isThere) return Promise.reject(new ThreadTakesNoWords('thread_gone', 'The thread was deleted.'))
          world.toThreads.push({ threadId, text, by: options.author.name, from: options.outside.from })
          channels.changed(workspaceId, projectId)
          return Promise.resolve()
        },
        spentUsdOf: (thread: ThreadRecord) => thread.budget?.spentUsd ?? 0,
        isWithoutPrice: (thread: ThreadRecord) => thread.budget?.withoutPrice === true,
      }),
      pause: (workspaceId: string, projectId: string) => paused(workspaceId, projectId, true),
      resume: (workspaceId: string, projectId: string) => paused(workspaceId, projectId, false),
      spentUsd: () => Promise.resolve(world.spent),
      tell: (one: (typeof told)[number]) => void told.push(structuredClone(one)),
      changed: (workspaceId: string, projectId: string) => channels.changed(workspaceId, projectId),
      timers: {
        now,
        setTimeout(run: () => void, ms: number) {
          const timer = { run, at: now() + ms }
          timers.add(timer)
          return timer
        },
        clearTimeout: (timer: Timer) => void timers.delete(timer),
      },
    })
  }
  start()

  T.runner.onCall('threads:outsideWorkstream', async (args, call) => {
    const asked = args[1] as WorkstreamCall
    world.calls.push({ workspaceId: call.target.workspaceId, call: asked, by: call.actingFor, wake: call.wake === true })
    if (world.away) throw world.away
    return JSON.parse(JSON.stringify(await channels.call(call.target.workspaceId, JSON.parse(JSON.stringify(asked))))) as unknown
  })
  return world
}
