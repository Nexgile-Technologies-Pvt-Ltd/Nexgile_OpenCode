/**
 * A project's coordinator (THR-03, issue #144): the chat that answers in the project chat.
 *
 * The person writes in the project's Chat; each message wakes the coordinator, a hidden session
 * of the project in Coordinator mode (MSH-02), which reads and routes and never does the work
 * itself. Each turn starts with one wake message (`buildCoordinatorWake`): the project as it is
 * now and what woke it. It answers in the chat (its reply is the turn's last text; `NO_REPLY`
 * posts nothing), or starts threads with `start_thread`, whose cards appear under the person's
 * message. Turns of one project never overlap: events that arrive while one runs wait and wake
 * the next turn together.
 *
 * A new project's first open (`firstOpen`) may take a first look: when `exploreOnFirstOpen` is
 * on, the person has not written yet and its folder can be read, the chat says "Taking a first
 * look at <folder>…" and the coordinator is woken with a `first_open` event. It is decided once.
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { expandPath } from '@nexgile/shared/utils'
import { loadProjectMemory } from '@nexgile/shared/projects'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { COORDINATOR_MODE_SLUG } from '@nexgile/shared/modes'
import {
  appendProjectChatEntry,
  buildCoordinatorWake,
  COORDINATOR_NO_REPLY,
  FIRST_OPEN_EVENT,
  firstOpenEventText,
  newThreadsId,
  readProjectChat,
  readThreadsIndex,
  threadState,
  THREADS_TITLE_MAX,
  updateThreads,
  updateThreadsIndex,
  type CoordinatorWakeEvent,
  type ProjectChatEntry,
  threadReportEventText,
  type ThreadRecord,
  type ThreadReport,
} from '@nexgile/shared/threads'
import type { ThreadsSettings } from '@nexgile/shared/threads/settings'
import { projectThreadSettings, projectThreadsAtOnce } from '@nexgile/shared/threads/project-settings'
import type { StartThreadToolInput, StartThreadToolResult, ThreadListToolRow, ThreadsToolCallbacks } from '@nexgile/session-tools-core'
import type { ISessionManager } from '../handlers/session-manager-interface'
import { findGitRoot } from '../services/project-folder-check'
import { threadModeSlug } from './runner'

/** What the coordinator needs of the session manager. */
export type CoordinatorSessions = Pick<ISessionManager, 'createSession' | 'getSession' | 'sendMessage' | 'onSessionComplete' | 'onSessionActivity'>
  // THR-21: Coordinator effort on each turn, and Restart coordinator.
  & Partial<Pick<ISessionManager, 'setSessionThinkingLevel' | 'cancelProcessing'>>

export interface CoordinatorHost {
  sessions: CoordinatorSessions
  settings(): ThreadsSettings
  /** The project's chat or threads changed. */
  changed(workspaceId: string, projectId: string): void
  /** Whether a folder is trusted (threads work only there; the coordinator reads only there). */
  isFolderTrusted(folder: string): boolean
  /** A thread was started (THR-04 runs it). */
  onThreadStarted?(workspaceId: string, project: LoadedProject, thread: ThreadRecord): void
  log?: { info(message: string): void; warn(message: string): void }
  /** No progress for this long fails the turn (default 5 min). */
  idleMs?: number
  /** A turn runs at most this long (default 30 min). */
  maxMs?: number
}

/** What a coordinator session is answering, for its tools. */
interface Binding {
  workspaceId: string
  projectId: string
  /** The person's message the current turn answers, if any. */
  replyTo?: string
}

const DEFAULT_IDLE_MS = 5 * 60_000
const DEFAULT_MAX_MS = 30 * 60_000

/** A folder this process can list. */
function readableFolder(path: string): boolean {
  try {
    if (!statSync(path).isDirectory()) return false
    readdirSync(path)
    return true
  } catch {
    return false
  }
}

export class ProjectCoordinator {
  private readonly pending = new Map<string, CoordinatorWakeEvent[]>()
  private readonly running = new Map<string, Promise<void>>()
  private readonly bindings = new Map<string, Binding>()
  /** THR-21: the turn running now, per project: its session and what it answers. */
  private readonly current = new Map<string, { sessionId?: string; events: CoordinatorWakeEvent[]; restarted?: boolean }>()

  constructor(
    private readonly host: CoordinatorHost,
    /** The project, by id or slug, with its workspace folder (throws when not found). */
    private readonly resolve: (workspaceId: string, projectIdOrSlug: string) => LoadedProject,
  ) {}

  /** Whether the project's coordinator is answering. */
  isWorking(projectId: string): boolean {
    for (const key of this.running.keys()) if (key.endsWith(`:${projectId}`)) return true
    return false
  }

  /** Resolves when the project's coordinator has nothing left to do (tests). */
  async idle(workspaceId: string, projectId: string): Promise<void> {
    for (;;) {
      const run = this.running.get(`${workspaceId}:${projectId}`)
      if (!run) return
      await run
    }
  }

  /** The person's message in the project chat: recorded, then the coordinator is woken for it. */
  postMessage(workspaceId: string, projectIdOrSlug: string, text: string, files: string[] = []): ProjectChatEntry {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const trimmed = text.trim()
    if (!trimmed) throw new Error('The message is empty')
    const entry = appendProjectChatEntry(root, config.slug, {
      id: newThreadsId('msg'),
      at: new Date().toISOString(),
      kind: 'user_message',
      text: trimmed,
      files,
    })
    // The person wrote first: the project takes no first look of its own.
    const index = readThreadsIndex(root, config.slug)
    if (index.firstOpenPending) {
      updateThreadsIndex(root, config.slug, next => {
        next.firstOpenPending = undefined
        next.firstOpenedAt ??= entry.at
      })
    }
    this.host.changed(workspaceId, config.id)
    if (entry.kind === 'user_message') this.enqueue(workspaceId, project, { kind: 'person', entry })
    return entry
  }

  /**
   * The project page opened. A project made while Threads was on is opened for the first time
   * once: then, unless the setting is off, the person wrote already, or no folder can be read,
   * the chat says it takes a first look and the coordinator is woken for it.
   */
  firstOpen(workspaceId: string, projectIdOrSlug: string): { firstLook: boolean } {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    if (!readThreadsIndex(root, config.slug).firstOpenPending) return { firstLook: false }
    const at = new Date().toISOString()
    updateThreadsIndex(root, config.slug, index => {
      index.firstOpenPending = undefined
      index.firstOpenedAt ??= at
    })
    if (!this.host.settings().exploreOnFirstOpen) return { firstLook: false }
    if (readProjectChat(root, config.slug).some(e => e.kind === 'user_message')) return { firstLook: false }
    const raw = config.workingDirectory?.trim()
    const folder = raw ? expandPath(raw) : null
    if (!folder || !readableFolder(folder)) return { firstLook: false }
    appendProjectChatEntry(root, config.slug, { id: newThreadsId('msg'), at, kind: 'event', event: 'first_look', folder })
    this.host.changed(workspaceId, config.id)
    this.enqueue(workspaceId, project, { kind: 'system', type: FIRST_OPEN_EVENT, at, text: firstOpenEventText(folder) })
    return { firstLook: true }
  }

  /**
   * A thread reported (THR-04): the coordinator is woken for it, as data. Its report is in the
   * chat already, so it posts only what adds to it (or NO_REPLY).
   */
  threadReported(workspaceId: string, projectIdOrSlug: string, thread: Pick<ThreadRecord, 'id' | 'title'>, report: ThreadReport): void {
    let project: LoadedProject
    try {
      project = this.resolve(workspaceId, projectIdOrSlug)
    } catch {
      return
    }
    this.enqueue(workspaceId, project, {
      kind: 'thread',
      type: 'thread_report',
      at: new Date().toISOString(),
      threadId: thread.id,
      text: threadReportEventText(thread, report),
    })
  }

  /**
   * **Restart coordinator** (THR-21): the reply it is writing stops and is lost; what it was
   * answering goes to a fresh coordinator chat, and the project chat says it was restarted.
   * Threads are not affected.
   */
  async restart(workspaceId: string, projectIdOrSlug: string): Promise<void> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const key = `${workspaceId}:${config.id}`
    const turn = this.current.get(key)
    const previous = readThreadsIndex(root, config.slug).coordinatorSessionId
    // The next turn starts a fresh coordinator chat.
    updateThreadsIndex(root, config.slug, index => { index.coordinatorSessionId = undefined })
    if (previous) this.bindings.delete(previous)
    appendProjectChatEntry(root, config.slug, {
      id: newThreadsId('msg'),
      at: new Date().toISOString(),
      kind: 'event',
      event: 'coordinator_restarted',
    })
    this.host.log?.info(`[threads] coordinator of ${config.slug} restarted`)
    this.host.changed(workspaceId, config.id)
    if (turn) {
      turn.restarted = true
      if (turn.sessionId) await this.host.sessions.cancelProcessing?.(turn.sessionId, true).catch(() => {})
    }
  }

  /** The tools of a coordinator session, or null when the session is no project's coordinator. */
  toolCallbacksFor(sessionId: string): ThreadsToolCallbacks | null {
    const binding = this.bindings.get(sessionId)
    if (!binding) return null
    return {
      startThread: async (input) => this.startThread(binding, input),
      listThreads: async () => this.listThreads(binding),
    }
  }

  // ─── Turns ────────────────────────────────────────────────────────────────

  private enqueue(workspaceId: string, project: LoadedProject, event: CoordinatorWakeEvent): void {
    const key = `${workspaceId}:${project.config.id}`
    const queue = this.pending.get(key) ?? []
    queue.push(event)
    this.pending.set(key, queue)
    if (this.running.has(key)) return
    const run = (async () => {
      try {
        for (;;) {
          const events = this.pending.get(key) ?? []
          this.pending.delete(key)
          if (events.length === 0) break
          await this.turn(workspaceId, project.config.id, events)
        }
      } finally {
        this.running.delete(key)
        this.host.changed(workspaceId, project.config.id)
      }
    })()
    this.running.set(key, run)
    this.host.changed(workspaceId, project.config.id)
  }

  private async turn(workspaceId: string, projectId: string, events: CoordinatorWakeEvent[]): Promise<void> {
    let project: LoadedProject
    try {
      project = this.resolve(workspaceId, projectId)
    } catch {
      return // deleted meanwhile
    }
    const { workspaceRootPath: root, config } = project
    const persons = events.filter((e): e is Extract<CoordinatorWakeEvent, { kind: 'person' }> => e.kind === 'person')
    const replyTo = persons.at(-1)?.entry.id
    const key = `${workspaceId}:${config.id}`
    const turn: { sessionId?: string; events: CoordinatorWakeEvent[]; restarted?: boolean } = { events }
    this.current.set(key, turn)
    try {
      const sessionId = await this.ensureSession(workspaceId, project)
      turn.sessionId = sessionId
      if (turn.restarted) throw new Error('restarted')
      this.bindings.set(sessionId, { workspaceId, projectId: config.id, replyTo })
      const folder = config.workingDirectory?.trim() ? expandPath(config.workingDirectory.trim()) : null
      const settings = this.host.settings()
      const wake = buildCoordinatorWake({
        project: {
          name: config.name,
          goal: config.goal,
          folder,
          folderIsGit: folder ? existsSync(folder) && findGitRoot(folder) !== null : false,
          folderTrusted: folder ? this.host.isFolderTrusted(folder) : null,
          openPullRequests: config.threadsOpenPullRequests !== false,
          maxAtOnce: projectThreadsAtOnce(config, settings.maxAtOnce),
        },
        instructions: config.details ?? '',
        memory: loadProjectMemory(root, config.slug, 1500) ?? '',
        threads: readThreadsIndex(root, config.slug).threads,
        chat: readProjectChat(root, config.slug),
        events,
      })
      const reply = (await this.waitForReply(sessionId, () => this.host.sessions.sendMessage(sessionId, wake))).trim()
      if (turn.restarted) throw new Error('restarted')
      if (reply && reply !== COORDINATOR_NO_REPLY) {
        appendProjectChatEntry(root, config.slug, {
          id: newThreadsId('msg'),
          at: new Date().toISOString(),
          kind: 'coordinator_message',
          text: reply,
          ...(replyTo ? { replyTo } : {}),
        })
      }
    } catch (error) {
      if (turn.restarted) {
        // Restart coordinator: its reply is lost, and what it answered wakes the fresh chat first.
        this.pending.set(key, [...events, ...(this.pending.get(key) ?? [])])
        return
      }
      const detail = error instanceof Error ? error.message : String(error)
      this.host.log?.warn(`[threads] coordinator of ${config.slug} failed: ${detail}`)
      appendProjectChatEntry(root, config.slug, {
        id: newThreadsId('msg'),
        at: new Date().toISOString(),
        kind: 'event',
        event: 'coordinator_failed',
        detail,
      })
    } finally {
      if (this.current.get(key) === turn) this.current.delete(key)
    }
    this.host.changed(workspaceId, config.id)
  }

  /** The project's coordinator session: the one on record while it exists, else a new one. */
  private async ensureSession(workspaceId: string, project: LoadedProject): Promise<string> {
    const { workspaceRootPath: root, config } = project
    // THR-21: Coordinator profile and effort, as they are set now.
    const { coordinator, threads } = projectThreadSettings(config)
    // "Same as threads": the coordinator's profile defaults to the threads'.
    const connection = coordinator.connection ?? threads.connection
    const effort = coordinator.effort
    const recorded = readThreadsIndex(root, config.slug).coordinatorSessionId
    const existing = recorded ? await this.host.sessions.getSession(recorded) : null
    // A chat keeps its connection once it started: another profile takes a fresh coordinator chat.
    if (recorded && existing && (!connection || existing.llmConnection === connection)) {
      if (effort && existing.thinkingLevel !== effort) this.host.sessions.setSessionThinkingLevel?.(recorded, effort)
      return recorded
    }
    const folder = config.workingDirectory?.trim() ? expandPath(config.workingDirectory.trim()) : null
    const session = await this.host.sessions.createSession(workspaceId, {
      name: `${config.name} · Coordinator`,
      hidden: true,
      modeSlug: COORDINATOR_MODE_SLUG,
      projectId: config.id,
      ...(connection ? { llmConnection: connection } : {}),
      ...(effort ? { thinkingLevel: effort } : {}),
      // Coordinator mode reads only (no edit, command or MCP tool): nothing it does asks the person,
      // and nobody would see a prompt in a hidden chat.
      permissionMode: 'allow-all',
      // It reads the folder only once the person trusted it, as threads work only there.
      workingDirectory: folder && this.host.isFolderTrusted(folder) ? folder : 'none',
    })
    updateThreadsIndex(root, config.slug, index => { index.coordinatorSessionId = session.id })
    this.host.log?.info(`[threads] coordinator of ${config.slug} is session ${session.id}`)
    return session.id
  }

  /** Sends the wake and resolves with the turn's last text. */
  private waitForReply(sessionId: string, send: () => Promise<void>): Promise<string> {
    const { sessions } = this.host
    const idleMs = this.host.idleMs ?? DEFAULT_IDLE_MS
    const maxMs = this.host.maxMs ?? DEFAULT_MAX_MS
    return new Promise<string>((resolve, reject) => {
      let settled = false
      let idleTimer: ReturnType<typeof setTimeout> | undefined
      const cleanups: Array<() => void> = []
      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        for (const cleanup of cleanups) cleanup()
        clearTimeout(idleTimer)
        fn()
      }
      const armIdle = () => {
        clearTimeout(idleTimer)
        idleTimer = setTimeout(() => finish(() => reject(new Error(`no progress for ${Math.round(idleMs / 1000)} s`))), idleMs)
      }
      cleanups.push(sessions.onSessionActivity(sessionId, armIdle))
      cleanups.push(sessions.onSessionComplete((evt) => {
        if (evt.sessionId !== sessionId) return
        if (evt.reason !== 'complete') {
          finish(() => reject(new Error(evt.reason === 'error' ? 'the turn failed' : 'the turn was stopped')))
          return
        }
        finish(() => resolve(evt.finalText ?? ''))
      }))
      armIdle()
      const cap = setTimeout(() => finish(() => reject(new Error('the turn ran too long'))), maxMs)
      cleanups.push(() => clearTimeout(cap))
      void Promise.resolve().then(send).catch((err: unknown) => finish(() => reject(err instanceof Error ? err : new Error(String(err)))))
    })
  }

  // ─── Tools ────────────────────────────────────────────────────────────────

  private startThread(binding: Binding, input: StartThreadToolInput): StartThreadToolResult {
    const project = this.resolve(binding.workspaceId, binding.projectId)
    const { workspaceRootPath: root, config } = project
    const title = input.title?.replace(/\s+/g, ' ').trim().slice(0, THREADS_TITLE_MAX)
    const task = input.task?.trim()
    if (!title) throw new Error('A thread needs a title')
    if (!task) throw new Error('A thread needs a task')
    if (input.mode && threadModeSlug(input.mode) !== input.mode) throw new Error(`There is no mode "${input.mode}" a thread can run in`)
    const chat = readProjectChat(root, config.slug)
    const persons = new Set(chat.filter(e => e.kind === 'user_message').map(e => e.id))
    // Its card sits under the person's message: the one named, else the one this turn answers.
    const fromEntryId = input.message_id && persons.has(input.message_id) ? input.message_id : binding.replyTo
    const existing = new Set(readThreadsIndex(root, config.slug).threads.map(th => th.id))
    const waitsFor = (input.waits_for ?? []).filter(id => existing.has(id))
    const at = new Date().toISOString()
    const folder = config.workingDirectory?.trim() ?? ''
    const record: ThreadRecord = {
      id: newThreadsId('thr'),
      title,
      task,
      ...(fromEntryId ? { fromEntryId } : {}),
      createdAt: at,
      lastActivityAt: at,
      ...(input.mode && input.mode !== 'code' ? { mode: input.mode } : {}),
      folder,
      isolation: this.host.settings().defaultIsolation,
      waitsFor,
      doneWhen: (input.done_when ?? []).map(line => line.trim()).filter(Boolean),
      labels: [],
    }
    updateThreads(root, config.slug, threads => { threads.push(record) })
    appendProjectChatEntry(root, config.slug, {
      id: newThreadsId('msg'),
      at,
      kind: 'thread_card',
      threadId: record.id,
      title,
      ...(fromEntryId ? { replyTo: fromEntryId } : {}),
    })
    this.host.log?.info(`[threads] ${config.slug}: started thread ${record.id} "${title}"`)
    this.host.changed(binding.workspaceId, config.id)
    this.host.onThreadStarted?.(binding.workspaceId, project, record)
    const now = readThreadsIndex(root, config.slug).threads.find(th => th.id === record.id) ?? record
    const state = threadState(now)
    return {
      threadId: record.id,
      state,
      message: state === 'queued'
        ? `Thread "${title}" is Queued: it starts by itself when it gets a place.`
        : `Thread "${title}" started.`,
    }
  }

  private listThreads(binding: Binding): ThreadListToolRow[] {
    const project = this.resolve(binding.workspaceId, binding.projectId)
    return [...readThreadsIndex(project.workspaceRootPath, project.config.slug).threads]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(th => ({
        id: th.id,
        title: th.title,
        state: threadState(th),
        folder: th.folder,
        ...(th.mode ? { mode: th.mode } : {}),
        createdAt: th.createdAt,
        ...(th.lastReport ? { lastReport: { outcome: th.lastReport.report.outcome, summary: th.lastReport.report.summary } } : {}),
      }))
  }
}
