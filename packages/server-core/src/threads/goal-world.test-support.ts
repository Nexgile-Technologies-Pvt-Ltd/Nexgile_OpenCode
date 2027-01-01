/**
 * A workstream with a goal, in a real Git repository, with a scripted coordinator and threads that do what the test says (AUT-7). The clock stands still
 * until the test moves it.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getThreadReportCallbacks } from '@nexgile/shared/agent'
import { createProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import { readProjectChat, readThreadsIndex, updateThreads, type ProjectChatEntry, type ThreadRecord } from '@nexgile/shared/threads'
import type { GoalFile, GoalInput, GoalPerson } from '@nexgile/shared/threads/goals'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { threadTrailer } from '@nexgile/shared/threads/worktrees'
import type { ThreadsToolCallbacks } from '@nexgile/session-tools-core'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import type { GoalActed } from './goal-rounds'
import { readGoal } from './goal-store'
import { ThreadsService, type ThreadsServiceHost } from './service'
import { ThreadWorktrees } from './worktrees'

export const MIA: GoalPerson = { id: 'mia', name: 'Mia Member' }
export const GOAL: GoalInput = { title: 'The tests take under 60 seconds', measure: { kind: 'command', command: './measure.sh' }, unit: 's', way: 'under', target: 60, every: 'day', at: '08:00', timeZone: 'UTC', weeklyUsd: 20 }
const DAY = 86_400_000

/** What the coordinator does with a round: `text` is what it was told. */
export type Script = (text: string, tools: ThreadsToolCallbacks) => Promise<string | void> | string | void

export const until = async (isDone: () => boolean, what: string) => {
  for (let i = 0; i < 1_000 && !isDone(); i++) await Bun.sleep(5)
  if (!isDone()) throw new Error(`timed out: ${what}`)
}

/**
 * The Thursday on which a world begins, one that is still to come: a thread notes the clock of this machine when it is made, and the commits of its work, which
 * have the time of the world, are looked for from then on.
 */
const THURSDAY = (() => {
  const soon = Math.floor(Date.now() / DAY) + 7
  return soon + ((4 - new Date(soon * DAY).getUTCDay() + 7) % 7)
})()
/** So many days after it, such as `2027-01-08`. */
export const day = (after: number): string => new Date((THURSDAY + after) * DAY).toISOString().slice(0, 10)

export class World {
  readonly root: string
  readonly folder: string
  service!: ThreadsService
  slug = ''
  projectId = ''
  /** Thursday, 07:00 in UTC: `days` later it is 08:30. */
  time = Date.parse(`${day(0)}T07:00:00Z`)
  may: 'yes' | 'no' | 'later' = 'yes'
  isOn = true
  /** What the coordinator does; without one it says that it has read it. */
  script: Script = () => 'I looked at it.'
  /** Everything that woke the coordinator. */
  told: string[] = []
  created: Array<CreateSessionOptions & { id: string }> = []
  cost = new Map<string, number>()
  /** What the model of a chat wrote, in tokens. */
  tokens = new Map<string, number>()
  cancelled: string[] = []
  acted: GoalActed[] = []
  sent: Array<{ sessionId: string; text: string }> = []
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  /** Chats whose turn is over. */
  private readonly resting = new Set<string>()
  private readonly activity = new Map<string, (event?: Record<string, unknown>) => void>()
  private pulls = 0

  constructor(readonly dir: string, private readonly over: Partial<ThreadsServiceHost> = {}) {
    this.root = join(dir, 'workspace')
    this.folder = join(dir, 'shop')
    // Otherwise another program was here, and this one goes on with what it left
    if (!existsSync(join(this.root, 'projects'))) this.make()
    this.start()
  }

  private make(): void {
    mkdirSync(this.folder, { recursive: true })
    this.git('init', '-q', '-b', 'main')
    this.git('config', 'user.email', 'dev@example.test')
    this.git('config', 'user.name', 'Dev')
    this.write({ 'measure.sh': '#!/bin/sh\ncat time.txt\n', 'time.txt': '90\n', 'tests.txt': '120\n' })
    this.commit('The shop')
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.folder, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: new Date(this.time).toISOString(), GIT_COMMITTER_DATE: new Date(this.time).toISOString() } }).trim()
  }

  write(files: Record<string, string>): void {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(this.folder, name), text, name.endsWith('.sh') ? { mode: 0o755 } : {})
  }

  commit(message: string): string {
    this.git('add', '-A')
    this.git('commit', '-q', '--allow-empty', '-m', message)
    return this.git('rev-parse', 'HEAD')
  }

  /** A program that starts, on the disk of the one before. */
  start(): void {
    this.service = new ThreadsService({
      resolveWorkspaceRoot: () => this.root,
      workspaceRoots: () => [this.root],
      sessions: this.sessions() as never,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 4, defaultIsolation: 'folder' }),
      onChanged: () => {},
      idleSweepMs: 0,
      github: { checkAt: async () => ({ state: 'none' }), viewerLogin: async () => null, prView: async () => { throw new Error('no network') }, findPr: async () => null, prFor: async () => null } as never,
      worktrees: new ThreadWorktrees({ base: join(this.dir, 'worktrees'), hooksBase: join(this.dir, 'hooks') }),
      goals: { isOn: () => this.isOn, may: () => this.may, acted: done => { this.acted.push(done) }, clock: { now: () => this.time, settleMs: 5, askAgainMs: [20, 20] } },
      ...this.over,
    })
  }

  private sessions() {
    const complete = new Set<(evt: SessionCompletionEvent) => void>()
    this.complete.clear()
    const world = this
    return {
      createSession: async (_ws: string, options?: CreateSessionOptions) => {
        const id = `s${process.pid}-${world.created.length + 1}`
        world.created.push({ ...options!, id })
        return { id } as never
      },
      sendMessage: async (sessionId: string, text: string) => {
        const { service } = world
        world.resting.delete(sessionId)
        const tools = service.coordinator.toolCallbacksFor(sessionId)
        if (!tools) return void world.sent.push({ sessionId, text })
        world.told.push(text)
        void (async () => {
          let event: Partial<SessionCompletionEvent>
          try {
            event = { reason: 'complete', finalText: (await world.script(text, tools)) || '' }
          } catch (error) {
            event = { reason: 'error', errorText: error instanceof Error ? error.message : String(error) }
          }
          // Of a program that was killed nothing comes back
          if (world.service === service) world.end(sessionId, event)
        })()
      },
      onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => { world.complete.add(listener); complete.add(listener); return () => { world.complete.delete(listener) } },
      onSessionActivity: (sessionId: string, listener: () => void) => { world.activity.set(sessionId, listener); return () => { world.activity.delete(sessionId) } },
      cancelProcessing: async (sessionId: string) => {
        world.cancelled.push(sessionId)
        // Nothing ends where nothing works
        if (!world.resting.has(sessionId)) world.end(sessionId, { reason: 'interrupted' })
      },
      isWaitingForPerson: () => false,
      getSession: async (id: string) => ({ id, isProcessing: false }) as never,
      costWithSubtasks: (id: string) => world.cost.get(id) ?? 0,
      getSessionSnapshot: (id: string) => ({ id, tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: world.cost.get(id) ?? 0 } }) as never,
      modelsUsedBy: (id: string) => (world.tokens.has(id) ? [{ id, model: 'some-model', usd: world.cost.get(id) ?? 0, tokens: world.tokens.get(id)! }] : []),
      getProjectUsage: async () => null as never,
      setSessionThinkingLevel: () => {},
      goOnWith: async () => ({ state: 'nothing' as const }),
    }
  }

  /** The turn of a chat is over. */
  end(sessionId: string, more: Partial<SessionCompletionEvent>): void {
    this.resting.add(sessionId)
    for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason: 'complete', ...more })
  }

  /** A request of a chat costs this much. */
  async pays(sessionId: string, usd: number): Promise<void> {
    this.cost.set(sessionId, (this.cost.get(sessionId) ?? 0) + usd)
    this.activity.get(sessionId)?.({ type: 'usage_update', requestId: `r${Math.random()}` })
    await Bun.sleep(1)
    // The calls of that step are done, and the next request would begin
    this.activity.get(sessionId)?.({ type: 'usage_update', requestId: `r${Math.random()}` })
    await Bun.sleep(1)
  }

  project(over: Parameters<typeof updateProject>[2] = {}, name = 'Shop'): this {
    const made = createProject(this.root, { name, workingDirectory: this.folder })
    this.slug = made.slug
    this.projectId = made.id
    updateProject(this.root, made.slug, { threadSettings: { startPolicy: 'start' }, ...over } as never)
    return this
  }

  get loaded() {
    return loadProjectById(this.root, this.projectId)!
  }

  get goal(): GoalFile {
    // A copy: a matcher of the tests may write into what it is given
    return structuredClone(readGoal(this.root, this.slug)!)
  }

  goalInput = GOAL

  get chat(): ProjectChatEntry[] {
    return readProjectChat(this.root, this.slug)
  }

  /** What the coordinator was asked for its rounds; `told` holds the reports of the threads too. */
  get asked(): string[] {
    return this.told.filter(text => text.includes('kind="goal_round"'))
  }

  /** What the chat says of the goal. */
  get news(): string[] {
    return this.chat.flatMap(entry => (entry.kind === 'event' && entry.event === 'goal' ? [entry.goal!.what] : []))
  }

  get threads(): ThreadRecord[] {
    return readThreadsIndex(this.root, this.slug).threads
  }

  thread(title: string): ThreadRecord {
    const found = this.threads.findLast(one => one.title === title)
    if (!found) throw new Error(`No thread "${title}"`)
    return found
  }

  async set(over: Partial<GoalInput> = {}, by: GoalPerson = MIA): Promise<void> {
    const before = readGoal(this.root, this.slug)
    this.service.goals!.set('ws', this.projectId, { ...GOAL, ...over }, before && before.goal.state !== 'over' ? before.goal.version : null, by)
    await this.settled()
  }

  async act(action: 'pause' | 'resume' | 'end' | 'round_now' | 'count_from_now', by: GoalPerson = MIA): Promise<void> {
    this.service.goals!.act('ws', this.projectId, action, this.goal.goal.version, by)
    await this.settled()
  }

  /** Nothing of the goal and its coordinator runs any more. */
  async settled(): Promise<void> {
    for (let quiet = 0; quiet < 3;) {
      await this.service.goals!.idle(this.projectId)
      await this.service.coordinator.idle('ws', this.projectId)
      await Bun.sleep(8)
      const isStarting = this.threads.some(one => one.running && !one.sessionId)
      quiet = this.service.goals!.measuring() === 0 && !this.service.coordinator.isWorking(this.projectId) && !isStarting ? quiet + 1 : 0
    }
  }

  /** So many days later, and what is due then is done. */
  async days(count: number): Promise<void> {
    if (count > 0) this.time = Math.floor(this.time / DAY + count) * DAY + 8.5 * 3_600_000
    this.service.goals!.look('ws', this.projectId)
    await this.settled()
  }

  /** The thread has begun: its chat hears and can report. */
  async begun(title: string): Promise<string> {
    await until(() => this.activity.has(this.thread(title).sessionId ?? '') && !!getThreadReportCallbacks(this.thread(title).sessionId!), `${title} works`)
    return this.thread(title).sessionId!
  }

  /** The thread's turn ends, with this report or without one. */
  async reports(title: string, report?: Parameters<NonNullable<ReturnType<typeof getThreadReportCallbacks>>['report']>[0]): Promise<void> {
    const sessionId = await this.begun(title)
    if (report) await getThreadReportCallbacks(sessionId)!.report(report)
    this.end(sessionId, { finalText: 'Done.' })
    await until(() => !this.thread(title).running, `${title} reports`)
    this.service.changed('ws', this.projectId)
    await this.settled()
  }

  /** The thread reports, with a pull request. */
  async opens(title: string): Promise<number> {
    await this.reports(title, { outcome: 'finished', summary: `${title}: done.`, did: '' })
    const { id } = this.thread(title)
    const number = ++this.pulls
    updateThreads(this.root, this.slug, threads => {
      threads.find(one => one.id === id)!.pr = { number, url: `https://git.example.test/shop/pull/${number}`, repo: 'team/shop', state: 'open', checks: 'passing', review: 'none', at: new Date(this.time).toISOString() }
    })
    this.service.changed('ws', this.projectId)
    await this.settled()
    return number
  }

  /** Its pull request is merged, as one commit that changes these files. */
  async merges(title: string, files: Record<string, string>): Promise<string> {
    if (!this.thread(title).pr) await this.opens(title)
    const { id, pr } = this.thread(title)
    this.write(files)
    const commit = this.commit(`${title} (#${pr!.number})\n\n${threadTrailer(this.projectId, id)}`)
    updateThreads(this.root, this.slug, threads => { threads.find(one => one.id === id)!.pr!.state = 'merged' })
    this.service.changed('ws', this.projectId)
    await this.settled()
    return commit
  }

  /** The program is gone in this moment. */
  kill(): void {
    this.service.goals!.stop()
    this.complete.clear()
    this.activity.clear()
  }

  async again(): Promise<void> {
    this.start()
    this.service.watchProject('ws', this.projectId)
    await this.service.runner.markCutOff('ws', this.projectId)
    this.service.coordinator.resume('ws', this.projectId)
    await this.settled()
  }
}
