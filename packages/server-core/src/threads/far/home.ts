/**
 * The workspace's side of threads that work on machines of their own (MCH-2, issue #2327; the messages are in protocol.ts).
 *
 * A thread that starts on its own machine has `ThreadRecord.machine` from then on. The workspace asks the platform for the machine, gives it
 * what the thread needs (kit.ts), and from then on shows what the machine tells: the thread's record, its chats, its files. What the thread
 * is told goes the other way as notes (notes.ts), which wake the machine when it sleeps. `HomeThreadRunner` (home-runner.ts) is what the
 * rest of the engine sees of it.
 */
import { createHash, randomUUID } from 'crypto'
import { closeSync, openSync, readSync, statSync } from 'fs'
import { join, sep } from 'path'
import type { Message, StoredAttachment } from '@nexgile/core/types'
import type { CredentialId } from '@nexgile/shared/credentials'
import { CodedError, RPC_CHANNELS, type SendMessageOptions } from '@nexgile/shared/protocol'
import { getSessionPath, validateSessionId } from '@nexgile/shared/sessions'
import {
  appendProjectChatEntry, getProjectThreadsPath, onOwnMachine, parseThreadRecord, readProjectChat, readThreadsIndex, THREAD_FIELDS_OF_WORKSPACE, threadState, updateThreads, WANTS_TO_REMEMBER_MAX,
  type ThreadMachineRecord, type ThreadMachineSize, type ThreadMachinesOffer, type ThreadPr, type ThreadRecord, type ThreadReport,
} from '@nexgile/shared/threads'
import { appendProjectUsageRecord, getProjectPath, readProjectUsageRecords, type LoadedProject } from '@nexgile/shared/projects'
import type { ThreadAppStatus } from '@nexgile/shared/threads/apps'
import { endsOfBoth } from '@nexgile/shared/threads/ended-requests'
import { PASTED_FILES_DIR } from '../attached-files'
import { HeardChats, type FarChats } from './chats'
import { inside, placeFiles } from './files'
import { dropKit, packKit } from './kit'
import { LineError, lineReason, type SeenMachine, type WorkspaceLine } from './line'
import { NotesForMachine } from './notes'
import { ArrivingPack, partOf } from './pack'
import { FILE_PART_BYTES, type FarEvent, type FilesAnswer, type Happening, type Heard, type HelloAnswer, type HomeMessage, type KitHead, type MachineMessage, type Note, type NoteBody, type NotesAnswer, type NotKnown, type Person, type SignIn, type ToldAnswer, type WorkspaceNow } from './protocol'
import { placeWork, WorkNeedsMore, type WorkHead } from './work'

export const SEND_MESSAGE = RPC_CHANNELS.sessions.SEND_MESSAGE
/** How long after a message that did not arrive it is sent again. */
const AGAIN_AFTER_MS = [1_000, 3_000, 10_000, 30_000, 60_000]
/** How often the machines are looked at while a thread waits for its own. */
const LOOK_EVERY_MS = 10_000
/** How long somebody's click waits for a machine that sleeps, before it is told that the machine starts. */
const WAKE_WITHIN_MS = 25_000
/** A finished thread's machine goes this long after anybody last did something there. */
const OVER_AFTER_MS = 10 * 60_000
/** The same while another thread of the workspace waits in the line for a place. */
const ROOM_AFTER_MS = 20_000
/** A resolved thread's machine that had to stay is asked again after this long. */
const RESOLVED_AGAIN_MS = 30_000
/** How long it is known whether the platform has machines for threads. */
const OFFER_KNOWN_MS = 30_000
const OFFER_SHOWN_MS = 1_500
/** How long changes of the thread's fields in the workspace are gathered before the machine hears of them. */
const NOW_AFTER_MS = 300
/** So long a machine that was let go may still say something: it tells what is left, and ends. */
const LAST_WORDS_MS = 60_000
const DAY_MS = 24 * 60 * 60_000

export interface FarThreadsHost {
  line: WorkspaceLine
  chats: FarChats
  resolve(workspaceId: string, projectIdOrSlug: string): LoadedProject
  changed(workspaceId: string, projectId: string): void
  /** An event of the thread's machine for the pages of the workspace, or for one of them. */
  push(workspaceId: string, event: FarEvent, threadId: string): void
  /** The machine of the thread does not run any more: what ran there is gone. */
  gone?(threadId: string): void
  /** The folder of the workspace's data: the paths that a machine names are in it. */
  dataFolder: string
  /** Where the browser keeps what it made for each chat. */
  browserFolder: string
  /** For packs on their way. */
  scratch: string
  /** What a thread of the project signs in with; `renew` one that ran out. */
  signIns(workspaceId: string, project: LoadedProject, renew?: CredentialId): Promise<SignIn[]>
  /** Files of the thread are here now. */
  filesPlaced?(workspaceId: string, project: LoadedProject, what: { artifacts: string[]; hasLibrary: boolean }): void
  /** A chat of the thread that its machine does not have any more. */
  forgetChat(sessionId: string): Promise<void>
  /** The thread reported, and what it did is here. */
  reported(workspaceId: string, project: LoadedProject, thread: ThreadRecord, report: ThreadReport): void
  event(workspaceId: string, project: LoadedProject, thread: ThreadRecord, type: string, text: string, quiet?: boolean): void
  pullRequest(workspaceId: string, project: LoadedProject, threadId: string): void
  /** The machine looked for the thread's pull requests after a turn, and one of them had ended. */
  looked(workspaceId: string, project: LoadedProject, threadId: string): Promise<void>
  messageProject(workspaceId: string, project: LoadedProject, threadId: string, input: unknown): Promise<{ message: string }>
  /** No machine for this thread: it works in the workspace. */
  comesHome(workspaceId: string, project: LoadedProject, threadId: string): Promise<void>
  /** Its machine cannot start, and will not by itself. */
  cannotStart(workspaceId: string, project: LoadedProject, thread: ThreadRecord, seen: SeenMachine): void
  /** What the project's chats that are not this thread's cost. */
  spentElsewhere?(workspaceId: string, project: LoadedProject, thread: ThreadRecord): Promise<number | undefined>
  /** For whom the thread works, in the platform's name of the person; null: nobody. */
  personOf(thread: ThreadRecord): string | null
  isPaused(project: LoadedProject): boolean
  log?: { info(message: string): void; warn(message: string): void }
  now?(): number
  timing?: Partial<FarTiming>
}

export interface FarTiming { againMs: readonly number[]; lookMs: number; wakeMs: number; overMs: number; roomMs: number; nowMs: number }

/** What this process knows of a thread's machine. All of it is found again after a restart. */
interface Live {
  workspaceId: string
  projectId: string
  threadId: string
  notes: NotesForMachine
  /** The run of the machine that is heard. */
  run?: string
  /** The run that was let go last, and when: what it still says are its last words, and no sign that it is awake. */
  rested?: { run: string; at: number }
  /** One step after another. */
  queue: Promise<unknown>
  sending?: Promise<void>
  /** Its machine is about to go. */
  ending?: boolean
  failures: number
  timer?: ReturnType<typeof setTimeout>
  /** What the machine says that it heard of the workspace last (`WorkspaceNow`). */
  heard?: Heard
  nowTimer?: ReturnType<typeof setTimeout>
  asking: boolean
  awaken: Set<() => void>
  usedAt: number
  /** When its machine last had to stay although nobody seemed to need it. */
  heldAt?: number
  overTimer?: ReturnType<typeof setTimeout>
  /** Its record was changed here since the machine told it. */
  wantsRecord?: boolean
  /** The chats that show what waits for them. */
  shown: Set<string>
  /** The kit that the machine is fetching. */
  kit?: { id: string; file: string }
  /** Its checkouts, as paths of the workspace: what is in them is on the machine. */
  folders: string[]
  app?: ThreadAppStatus
}

/** Notes that wait until the machine runs again by itself. */
const waitsForNextRun = (note: NoteBody): boolean =>
  note.do === 'note' || note.do === 'end_merge_grant' || (note.do === 'thread_message' && !note.run) || (note.do === 'message' && !!note.options.holdIfIdle)

/** While the workstream is paused these wait, as they do for a thread in the workspace. */
const waitsWhilePaused = (note: NoteBody): boolean => note.do === 'message' || note.do === 'wake' || note.do === 'thread_message'

/** `data.reason` says it to the page. */
export class MachineStarts extends CodedError {
  constructor() {
    super('HANDLER_ERROR', 'The machine of this thread starts now. Try again in a moment.', { reason: 'thread_machine_starts' })
  }
}

export class FarThreads {
  private readonly live = new Map<string, Live>()
  private readonly heard = new Map<string, HeardChats>()
  private look: ReturnType<typeof setTimeout> | null = null
  private readonly timing: FarTiming
  private closed = false
  /** This run of the workspace. */
  private readonly run = randomUUID()
  private readonly arriving: ArrivingPack

  constructor(private readonly host: FarThreadsHost) {
    this.arriving = new ArrivingPack(join(host.scratch, 'arriving'))
    this.timing = { againMs: AGAIN_AFTER_MS, lookMs: LOOK_EVERY_MS, wakeMs: WAKE_WITHIN_MS, overMs: OVER_AFTER_MS, roomMs: ROOM_AFTER_MS, nowMs: NOW_AFTER_MS, ...host.timing }
  }

  private now(): number {
    return this.host.now?.() ?? Date.now()
  }

  // ─── A machine for a thread ───────────────────────────────────────────────

  /** The thread works on a machine of its own from now on. */
  async begin(workspaceId: string, project: LoadedProject, threadId: string, size: ThreadMachineSize | undefined): Promise<void> {
    const at = new Date(this.now()).toISOString()
    this.patch(project, threadId, thread => { thread.machine = { at, ...(size ? { size } : {}) } })
    this.host.log?.info(`[threads] ${project.config.slug}: thread ${threadId} works on a machine of its own`)
    this.host.changed(workspaceId, project.config.id)
    void this.getMachine(this.liveOf(workspaceId, project, threadId))
  }

  /** Asks the platform for the machine, until it says yes or never. */
  private async getMachine(live: Live): Promise<void> {
    if (live.asking || this.closed) return
    live.asking = true
    try {
      for (let attempt = 0; !this.closed; attempt++) {
        const at = this.at(live)
        if (!at?.thread.machine || (at.thread.resolvedAt && !live.notes.waiting.length)) return
        try {
          const seen = await this.host.line.start({ threadId: live.threadId, ...(at.thread.machine.size ? { size: at.thread.machine.size } : {}), userId: this.host.personOf(at.thread) })
          if (!this.at(live)?.thread.machine) {
            // Stopped, or back in the workspace, before the platform answered: nobody else knows of this machine
            await this.host.line.rest(seen.id, 'now', null).catch((error: unknown) => { this.host.log?.warn(`[threads] the machine of thread ${live.threadId}, which left it, was not deleted: ${words(error)}`) })
            return
          }
          this.see(live, seen)
          this.lookSoon()
          return
        } catch (error) {
          if (lineReason(error) === 'not_offered') {
            this.host.log?.info(`[threads] thread ${live.threadId} gets no machine of its own: ${words(error)}`)
            const now = this.at(live)
            if (now) await this.host.comesHome(live.workspaceId, now.project, live.threadId)
            return
          }
          this.host.log?.warn(`[threads] no machine for thread ${live.threadId} yet: ${words(error)}`)
          await this.pause(attempt)
        }
      }
    } finally {
      live.asking = false
    }
  }

  private pause(attempt: number): Promise<void> {
    const ms = this.timing.againMs[Math.min(attempt, this.timing.againMs.length - 1)]!
    return new Promise((resolve) => { setTimeout(resolve, ms).unref?.() })
  }

  /** What the platform says of the machine. */
  private see(live: Live, seen: SeenMachine): void {
    const at = this.at(live)
    if (!at?.thread.machine) return
    const { machine } = at.thread
    const problem = seen.state === 'failed' ? { code: seen.problem ?? 'provider_error', at: machine.problem?.at ?? new Date(this.now()).toISOString() } : undefined
    const isAsleep = seen.state === 'stopped' || seen.state === 'stopping' ? true : machine.asleep
    const wakes = (isAsleep && ['waiting', 'copying', 'starting', 'running'].includes(seen.state)) || undefined
    const line = seen.line ? { place: seen.line.place, running: seen.line.running, max: seen.line.max } : undefined
    if (machine.id === seen.id && machine.problem?.code === problem?.code && machine.asleep === isAsleep && machine.wakes === wakes && machine.size === (seen.size ?? machine.size) && JSON.stringify(machine.line) === JSON.stringify(line)) return
    this.patchMachine(live, th => {
      // Another machine than the one that was: nothing of the thread is there yet
      if (th.id && th.id !== seen.id) th.since = undefined
      th.id = seen.id
      th.problem = problem
      th.asleep = isAsleep || undefined
      th.wakes = wakes
      th.size = seen.size ?? th.size
      th.line = line
    })
    if (isAsleep) this.fellAsleep(live)
    if (line && !machine.line) for (const one of this.live.values()) this.restWhenOver(one)
    if (problem && !machine.problem) {
      const now = this.at(live)
      if (now) this.host.cannotStart(live.workspaceId, now.project, now.thread, seen)
    }
    this.host.changed(live.workspaceId, live.projectId)
  }

  /** Looks at the machines while a thread waits for one, or something waits for a machine that does not answer. */
  private lookSoon(): void {
    if (this.look || this.closed) return
    this.look = setTimeout(() => {
      this.look = null
      void this.lookNow()
    }, this.timing.lookMs)
    this.look.unref?.()
  }

  /** The threads on machines of their own that this process knows, with their records, each workstream read once. */
  private known(): Array<{ live: Live; machine: ThreadMachineRecord }> {
    if (!this.live.size) return []
    return this.projects().flatMap(({ project }) => {
      try {
        return readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.flatMap(({ id, machine }) => (machine && this.live.has(id) ? [{ live: this.live.get(id)!, machine }] : []))
      } catch {
        return []
      }
    })
  }

  private async lookNow(): Promise<void> {
    // A machine that sleeps is not looked at: it says so itself when somebody starts it
    const waiting = this.known().filter(({ live, machine }) => !machine.problem && (live.failures > 2 || (!live.run && (!machine.asleep || this.hasToWake(live))))).map(({ live }) => live)
    if (!waiting.length) return
    try {
      const { items } = await this.host.line.machines()
      for (const live of waiting) {
        const seen = items.find(item => item.threadId === live.threadId && item.state !== 'deleting')
        const machine = this.at(live)?.thread.machine
        if (seen) this.see(live, seen)
        else if (machine?.id) this.wentAway(live)
      }
    } catch (error) {
      this.host.log?.warn(`[threads] the machines of threads were not read: ${words(error)}`)
    }
    this.lookSoon()
  }

  /** The machine was deleted: what the workspace has of the thread is all there is, and the next words for it get a new one. */
  private wentAway(live: Live): void {
    this.patchMachine(live, machine => {
      machine.id = undefined
      machine.since = undefined
      machine.asleep = true
      machine.wakes = undefined
      machine.problem = undefined
    })
    this.fellAsleep(live)
    this.host.changed(live.workspaceId, live.projectId)
    if (this.hasToWake(live)) void this.getMachine(live)
  }

  private fellAsleep(live: Live): void {
    live.run = undefined
    live.heard = undefined
    live.app = undefined
    this.host.gone?.(live.threadId)
    const at = this.at(live)
    if (at && (at.thread.running || at.thread.checking)) {
      // What it did goes on when its machine does: until then it stands still, and Resume is there as after a stop of the workspace
      live.wantsRecord = true
      this.patch(at.project, live.threadId, (thread) => {
        const waited = threadState(thread) === 'needs_you'
        thread.running = undefined
        thread.checking = undefined
        thread.stopped = { reason: 'app_closed', at: new Date(this.now()).toISOString(), ...(waited ? { waited } : {}) }
      })
    }
    for (const id of this.chatsOf(live.threadId, live.workspaceId)) this.host.chats.restFarSession(id)
  }

  private chatsOf(threadId: string, workspaceId: string): string[] {
    return this.host.chats.sessionIdsOf(workspaceId).filter(id => this.host.chats.farThreadOf(id) === threadId)
  }

  // ─── What the machine tells ───────────────────────────────────────────────

  /** The answer to a message of the machine of `threadId`. The platform says whose it is. */
  async take(machineId: string, threadId: string, message: HomeMessage): Promise<unknown> {
    // Just after a start of the workspace: its chats are read from the disk first
    void this.offer()
    await this.host.chats.waitForSessionsLoaded()
    const live = this.find(threadId)
    const at = live && this.at(live)
    if (!live || !at?.thread.machine || (at.thread.machine.id && at.thread.machine.id !== machineId)) return { kind: 'not_known' } satisfies NotKnown
    if (!at.thread.machine.id) this.patchMachine(live, machine => { machine.id = machineId })
    switch (message.kind) {
      case 'hello': return this.inTurn(live, () => this.hello(live, message))
      case 'told': return this.inTurn(live, async () => this.toldBy(live, message))
      case 'kit': {
        if (live.kit?.id !== message.id) throw new Error('The settings changed meanwhile')
        return { data: partOf(live.kit.file, message.part) }
      }
      case 'files': return this.inTurn(live, () => this.files(live, message))
      case 'credentials': return { items: await this.host.signIns(live.workspaceId, at.project, message.renew) }
      case 'attachment': return this.attachment(live, at.project, message)
      case 'message_project': return this.once(live, message.id, () => this.host.messageProject(live.workspaceId, at.project, threadId, message.input))
    }
  }

  private inTurn<T>(live: Live, work: () => Promise<T>): Promise<T> {
    const next = live.queue.then(work, work)
    live.queue = next.catch(() => undefined)
    return next
  }

  /** The same question again gets the same answer, and is not acted on twice. */
  private readonly answers = new Map<string, Promise<unknown>>()
  private once<T>(live: Live, id: string, work: () => Promise<T>): Promise<T> {
    const known = this.answers.get(id) as Promise<T> | undefined
    if (known) return known
    if (!live.notes.isNew(`ask:${id}`)) return Promise.resolve({ message: 'Sent.' } as T)
    live.notes.happened(`ask:${id}`)
    const answer = work()
    this.answers.set(id, answer)
    void answer.catch(() => undefined).finally(() => { setTimeout(() => this.answers.delete(id), 60_000).unref?.() })
    return answer
  }

  private async hello(live: Live, message: Extract<HomeMessage, { kind: 'hello' }>): Promise<HelloAnswer> {
    const at = this.at(live)
    if (!at?.thread.machine) return { kind: 'not_known' }
    live.run = message.run
    live.failures = 0
    this.heard.delete(live.threadId)
    if (message.hasThread) live.notes.done(message.done)
    const chats = message.hasThread ? [] : this.chatsOf(live.threadId, live.workspaceId)
    await Promise.all(chats.map(id => this.host.chats.flushSession(id)))
    this.dropKitOf(live)
    const file = join(this.host.scratch, `kit-${live.threadId}.pack`)
    const kit: KitHead | null = await packKit({
      workspaceRoot: at.project.workspaceRootPath, project: at.project, thread: at.thread, workspaceId: live.workspaceId, dataFolder: this.host.dataFolder,
      file, has: message.kit, withThread: !message.hasThread, done: live.notes.before(), chats,
      log: line => { this.host.log?.info(`[threads] ${line}`) },
    })
    if (kit) live.kit = { id: kit.id, file }
    this.patchMachine(live, machine => {
      machine.since ??= new Date(this.now()).toISOString()
      machine.asleep = machine.wakes = machine.line = undefined
      machine.settled = undefined
      machine.problem = undefined
      machine.heardAt = new Date(this.now()).toISOString()
    })
    this.host.log?.info(`[threads] ${at.project.config.slug}: the machine of thread ${live.threadId} is here${kit ? `, and gets ${kit.bytes} bytes` : ''}`)
    this.host.changed(live.workspaceId, live.projectId)
    for (const awake of [...live.awaken]) awake()
    live.heard = message.heard
    return { kind: 'ok', home: this.run, kit, ...(await this.forMachine(live)) }
  }

  private dropKitOf(live: Live): void {
    if (live.kit) dropKit(live.kit.file)
    live.kit = undefined
  }

  /** Files and work of the thread. They are placed when their last part is here. */
  private async files(live: Live, message: Extract<HomeMessage, { kind: 'files' }>): Promise<FilesAnswer | NotKnown> {
    const file = await this.arriving.take(message)
    if (!file) return { kind: 'ok' }
    const at = this.at(live)
    if (!at?.thread.machine) return { kind: 'not_known' }
    const { project } = at
    const root = project.workspaceRootPath
    const all = new Set(this.host.chats.sessionIdsOf(live.workspaceId))
    const again: string[] = []
    const mine = (chat: string): boolean => {
      validateSessionId(chat)
      return this.host.chats.farThreadOf(chat) === live.threadId || !all.has(chat)
    }
    const folders = new Set([at.thread.folder || project.config.workingDirectory || '', ...(at.thread.repos ?? []).map(repo => repo.folder), ...(at.thread.repoFolders ?? [])].filter(Boolean))
    try {
      const { artifacts, hasLibrary } = await placeFiles(file, { workspaceRoot: root, slug: project.config.slug, browserFolder: this.host.browserFolder, threadId: live.threadId }, join(this.host.scratch, `placing-${live.threadId}`), mine, async (head, bundle) => {
        if (!folders.has(head.folder)) throw new Error('This repository is not one of the thread')
        await this.takeWork(live, head, bundle, again)
      })
      if (artifacts.length || hasLibrary) this.host.filesPlaced?.(live.workspaceId, project, { artifacts, hasLibrary })
    } finally {
      this.arriving.drop(message.id)
    }
    this.host.changed(live.workspaceId, live.projectId)
    return { kind: 'ok', ...(again.length ? { again } : {}) }
  }

  private async takeWork(live: Live, head: WorkHead, bundle: string | null, again: string[]): Promise<void> {
    try {
      await placeWork(head, bundle, live.threadId)
    } catch (error) {
      if (!(error instanceof WorkNeedsMore)) throw error
      again.push(head.folder)
      return
    }
    if (head.isOther) return
    this.patchMachine(live, (machine) => {
      machine.handedOver = { at: new Date(this.now()).toISOString(), commit: head.commit, ...(head.base ? { base: head.base } : {}), ...(head.changes ? { changes: head.changes } : {}) }
    })
  }

  /** A part of a file that a message to the thread names. */
  private attachment(live: Live, project: LoadedProject, { path, part }: Extract<HomeMessage, { kind: 'attachment' }>): { data: string; more: boolean } {
    const root = project.workspaceRootPath
    const file = inside(root, path)
    const places = [join(getProjectThreadsPath(root, project.config.slug), PASTED_FILES_DIR), ...this.chatsOf(live.threadId, live.workspaceId).map(id => join(getSessionPath(root, id), 'attachments'))]
    if (!places.some(place => file.startsWith(place + sep))) throw new Error('This file does not belong to the thread')
    const from = part * FILE_PART_BYTES
    const size = statSync(file).size
    const data = Buffer.alloc(Math.max(0, Math.min(FILE_PART_BYTES, size - from)))
    const fd = openSync(file, 'r')
    try {
      const has = readSync(fd, data, 0, data.length, from)
      return { data: data.subarray(0, has).toString('base64'), more: from + has < size }
    } finally {
      closeSync(fd)
    }
  }

  private async toldBy(live: Live, message: Extract<HomeMessage, { kind: 'told' }>): Promise<ToldAnswer | NotKnown> {
    // A run of the machine that is over: its last words came late
    if (live.run && live.run !== message.run) return { kind: 'not_known' }
    const isLastWord = !live.run && live.rested?.run === message.run && this.now() - live.rested.at < LAST_WORDS_MS
    const isBack = !live.run && !isLastWord
    // It started for somebody, as for a visitor of its app: it does not go to sleep at once
    if (isBack) live.usedAt = this.now()
    if (!isLastWord) live.run = message.run
    live.failures = 0
    live.notes.done(message.done)
    live.heard = message.heard
    this.dropKitOf(live)
    const { workspaceId, threadId } = live
    let changed = isBack
    const heard = this.heard.get(threadId) ?? new HeardChats(this.host.chats, workspaceId)
    this.heard.set(threadId, heard)
    const again = message.chats?.length ? heard.take(threadId, message.chats) : []
    let ofPullRequest = false
    if (message.record) {
      live.wantsRecord = false
      ofPullRequest = this.takeRecord(live, message.record)
      changed = true
    }
    if (message.entries?.length) changed = this.takeEntries(live, message.entries) || changed
    if (message.usage?.length) this.takeUsage(live, message.usage)
    if (message.chatIds) {
      for (const id of this.chatsOf(threadId, workspaceId)) if (!message.chatIds.includes(id)) await this.host.forgetChat(id)
    }
    if (message.happenings?.length) {
      // What a report stands for is on the disk before the machine may forget it
      await Promise.all(this.chatsOf(threadId, workspaceId).map(id => this.host.chats.flushSession(id)))
      for (const happening of message.happenings) this.happen(live, happening)
      changed = true
    }
    const machine = this.at(live)?.thread.machine
    if (machine && !isLastWord && (machine.asleep || !machine.heardAt || this.now() - Date.parse(machine.heardAt) > 60_000)) {
      this.patchMachine(live, th => {
        th.asleep = th.wakes = th.line = undefined
        th.settled = undefined
        th.problem = undefined
        th.heardAt = new Date(this.now()).toISOString()
      })
      changed = true
    }
    this.showWaiting(live)
    if (message.app !== undefined) {
      live.app = message.app ?? undefined
      changed = true
    }
    if (changed) this.host.changed(workspaceId, live.projectId)
    if (isBack || message.hasGap) for (const sessionId of this.chatsOf(threadId, workspaceId)) this.host.push(workspaceId, { channel: RPC_CHANNELS.sessions.EVENT, args: [{ type: 'messages_restored', sessionId }] }, threadId)
    for (const event of message.events ?? []) this.host.push(workspaceId, event, threadId)
    const at = this.at(live)
    if (ofPullRequest && at) this.host.pullRequest(workspaceId, at.project, threadId)
    // Its turn is over, and the machine looked what came after a request that ended meanwhile
    if (at?.thread.endedPrs && !at.thread.running && at.thread.prLookup === undefined) void this.host.looked(workspaceId, at.project, threadId)
    if (isLastWord) return { kind: 'ok', home: this.run }
    this.restWhenOver(live)
    return { kind: 'ok', home: this.run, ...(again.length ? { again } : {}), ...(live.wantsRecord ? { wantsRecord: true as const } : {}), ...(await this.forMachine(live)) }
  }

  /** The thread's record is what its machine says, but for the fields of the workspace. True: its pull request is new, or ended. */
  private takeRecord(live: Live, told: ThreadRecord): boolean {
    const at = this.at(live)
    if (!at) return false
    const record = parseThreadRecord({ ...told, id: live.threadId })
    let isNews = false
    updateThreads(at.project.workspaceRootPath, at.project.config.slug, threads => {
      const index = threads.findIndex(th => th.id === live.threadId)
      const mine = threads[index]
      if (!mine) return
      const next: Record<string, unknown> = { ...record }
      for (const key of THREAD_FIELDS_OF_WORKSPACE) {
        if (mine[key] === undefined) delete next[key]
        else next[key] = mine[key]
      }
      const pr = pullRequestOfBoth(mine.pr, record.pr)
      isNews = !!record.pr && (record.pr.number !== mine.pr?.number || (isOpen(mine.pr) && !isOpen(record.pr)))
      if (pr) next.pr = pr
      const ends = endsOfBoth(mine.endedPrs, record.endedPrs)
      if (ends) next.endedPrs = ends
      threads[index] = parseThreadRecord(next)
      live.folders = foldersOf(threads[index])
    })
    return isNews
  }

  private takeEntries(live: Live, entries: NonNullable<Extract<HomeMessage, { kind: 'told' }>['entries']>): boolean {
    const at = this.at(live)
    if (!at) return false
    const { workspaceRootPath: root, config } = at.project
    const known = new Set(readProjectChat(root, config.slug).map(entry => entry.id))
    const fresh = entries.filter(entry => !known.has(entry.id) && 'threadId' in entry && entry.threadId === live.threadId)
    for (const entry of fresh) appendProjectChatEntry(root, config.slug, entry)
    return fresh.length > 0
  }

  /** What its turns cost is in the usage of the workstream, each once. */
  private takeUsage(live: Live, usage: NonNullable<Extract<HomeMessage, { kind: 'told' }>['usage']>): void {
    const at = this.at(live)
    if (!at) return
    const folder = getProjectPath(at.project.workspaceRootPath, at.project.config.slug)
    const known = new Set(readProjectUsageRecords(folder).map(row => `${row.ts} ${row.sessionId}`))
    for (const row of usage) if (!known.has(`${row.ts} ${row.sessionId}`)) appendProjectUsageRecord(folder, row)
  }

  private happen(live: Live, happening: Happening): void {
    if (!live.notes.isNew(happening.id)) return
    const at = this.at(live)
    if (!at) return
    if (happening.kind === 'report') {
      this.patch(at.project, live.threadId, thread => {
        thread.unread = true
        if (thread.machine) thread.machine.nothingChanged = happening.nothingChanged || undefined
      })
    } else if (happening.kind === 'memory') {
      this.patch(at.project, live.threadId, thread => {
        thread.wantsToRemember = [...(thread.wantsToRemember ?? []).filter(note => note.id !== happening.id), { id: happening.id, at: happening.at, heading: happening.heading, text: happening.text }].slice(-WANTS_TO_REMEMBER_MAX)
      })
    } else if (happening.type === 'budget_reached') this.patch(at.project, live.threadId, thread => { thread.unread = true })
    // Its name is kept first: a stop here leaves the coordinator without one wake, and not with two
    live.notes.happened(happening.id)
    const now = this.at(live)
    if (!now) return
    if (happening.kind === 'report') this.host.reported(live.workspaceId, now.project, now.thread, happening.report)
    else if (happening.kind === 'event') this.host.event(live.workspaceId, now.project, now.thread, happening.type, happening.text, happening.quiet)
  }

  // ─── What the workspace hands on ──────────────────────────────────────────

  /** Something for the thread. It is on the disk when this returns, and done once, when the machine runs. */
  note(workspaceId: string, project: LoadedProject, threadId: string, body: NoteBody): string {
    const live = this.liveOf(workspaceId, project, threadId)
    return this.hand(live, body)
  }

  private hand(live: Live, body: NoteBody): string {
    const note = live.notes.add(body, this.now())
    this.showWaiting(live)
    this.sendSoon(live)
    return note.id
  }

  /** What was said to the thread and its machine did not take yet stands at the end of its chat. */
  private showWaiting(live: Live): void {
    if (!live.notes.waiting.length && !live.shown.size) return
    const chat = this.at(live)?.thread.sessionId
    if (!chat) return
    const byChat = new Map<string, Message[]>([[chat, []]])
    for (const note of live.notes.waiting) {
      const waiting = messageOf(note, chat)
      if (waiting) byChat.set(waiting.chat, [...(byChat.get(waiting.chat) ?? []), waiting.message])
    }
    for (const id of live.shown) if (!byChat.has(id)) byChat.set(id, [])
    live.shown = new Set(byChat.keys())
    for (const [id, messages] of byChat) this.host.chats.showWaitingInFarSession(id, messages)
  }

  /** What waits for the thread's machine. */
  waiting(workspaceId: string, project: LoadedProject, threadId: string): ReturnType<NotesForMachine['add']>[] {
    return [...this.liveOf(workspaceId, project, threadId).notes.waiting]
  }

  drop(workspaceId: string, project: LoadedProject, threadId: string, id: string): boolean {
    return this.liveOf(workspaceId, project, threadId).notes.drop(id)
  }

  private hasToWake(live: Live): boolean {
    if (!live.notes.waiting.length) return false
    const at = this.at(live)
    const isHeld = !!at && (!!at.project.config.archivedAt || this.host.isPaused(at.project))
    return live.notes.waiting.some(note => !waitsForNextRun(note) && !(isHeld && waitsWhilePaused(note)))
  }

  /** The project goes on after a pause: what was kept for its threads is handed on. */
  projectResumed(projectId: string): void {
    for (const live of this.live.values()) if (live.projectId === projectId && live.notes.waiting.length) this.sendSoon(live)
  }

  /** A note for a thread by its id alone. */
  noteTo(threadId: string, body: NoteBody): string {
    const live = this.find(threadId)
    if (!live) throw new Error(`Thread not found: ${threadId}`)
    return this.hand(live, body)
  }

  private offered: { offer: ThreadMachinesOffer | null; at: number } | undefined
  /** Whether the platform has machines for threads now. While it does not answer, a thread asks for one and waits. */
  async isOffered(): Promise<boolean> {
    return (await this.offer()) !== null
  }

  /** What the platform has for threads now; null: nothing. While it does not answer, a thread waits for it. */
  async offer(): Promise<ThreadMachinesOffer | null> {
    if (this.offered && this.now() - this.offered.at < OFFER_KNOWN_MS) return this.offered.offer
    const asleep = this.known().filter(({ machine }) => machine.asleep && machine.id)
    try {
      const { isOn, max, sizes, ownSize, items } = await this.host.line.machines()
      this.offered = { offer: isOn ? { max, sizes, ...(ownSize ? { ownSize } : {}) } : null, at: this.now() }
      // Nobody tells the workspace that the machine of a thread that is over was deleted
      const there = new Set(items.filter(({ state }) => state !== 'deleting').map(({ id }) => id))
      for (const { live, machine } of asleep) if (!there.has(machine.id!) && this.at(live)?.thread.machine?.id === machine.id) this.wentAway(live)
    } catch (error) {
      if (lineReason(error) !== 'not_offered') return this.offered?.offer ?? { max: null, sizes: [] }
      this.offered = { offer: null, at: this.now() }
    }
    return this.offered.offer
  }

  /** What is known of it already, asked again behind it. */
  knownOffer(): ThreadMachinesOffer | null {
    void this.offer()
    return this.offered?.offer ?? null
  }

  /**
   * The same for a page: what is known already, asked again behind it. It waits shortly for the first answer, and where there were no machines
   * the last time: somebody may just have turned them on, and opens this page to see them.
   */
  async shownOffer(): Promise<ThreadMachinesOffer | null> {
    const asked = this.offer()
    const offer = this.offered?.offer ? this.offered.offer : await Promise.race([asked, new Promise<null>(resolve => setTimeout(resolve, OFFER_SHOWN_MS, null))])
    // Without a size the platform did not answer yet
    return offer?.sizes.length ? offer : null
  }

  private sendSoon(live: Live, afterMs = 0): void {
    if (live.sending || live.timer || this.closed) return
    live.timer = setTimeout(() => {
      live.timer = undefined
      void this.send(live)
    }, afterMs)
    live.timer.unref?.()
  }

  /** The notes that wait, and what changed here: the machine has them before it is asked for something. */
  private async sendAll(live: Live): Promise<void> {
    await live.sending
    await this.send(live)
  }

  private send(live: Live): Promise<void> {
    if (!live.sending && !live.ending && !this.closed) live.sending = this.sendNow(live).finally(() => {
      live.sending = undefined
      if (live.failures > 0 || live.notes.waiting.length) this.sendSoon(live, live.failures ? this.timing.againMs[Math.min(live.failures, this.timing.againMs.length) - 1] : 1_000)
    })
    return live.sending ?? Promise.resolve()
  }

  private async sendNow(live: Live): Promise<void> {
    const at = this.at(live)
    if (!at?.thread.machine) return
    const { machine } = at.thread
    if (!machine.id || machine.asleep || machine.problem) {
      if (this.hasToWake(live)) await this.wake(live)
      return
    }
    // It was not here yet: it asks for all of it when it is
    if (!machine.since) return
    try {
      const { notes, now } = await this.forMachine(live)
      if (!notes?.length && !now) return
      const answer = await this.call<NotesAnswer>(live, { kind: 'notes', home: this.run, notes: notes ?? [], ...(now ? { now } : {}) }, { userId: null, timeoutMs: 60_000 })
      live.failures = 0
      if (typeof answer.done === 'number') live.notes.done(answer.done)
      live.heard = answer.heard
    } catch (error) {
      live.failures++
      const reason = lineReason(error)
      if (reason === 'asleep') {
        this.patchMachine(live, th => { th.asleep = true })
        this.fellAsleep(live)
        this.host.changed(live.workspaceId, live.projectId)
      } else {
        this.host.log?.warn(`[threads] the machine of thread ${live.threadId} was not told: ${words(error)}`)
        this.lookSoon()
      }
    }
  }

  private async call<T>(live: Live, message: MachineMessage, options: { userId: string | null; timeoutMs: number }): Promise<T> {
    const id = this.at(live)?.thread.machine?.id
    if (!id) throw new LineError('asleep', 'The thread has no machine')
    return await this.host.line.call(id, message, options) as T
  }

  private async wake(live: Live): Promise<void> {
    this.patchMachine(live, machine => { machine.problem = undefined })
    await this.getMachine(live)
  }

  /** The notes that wait, and what changed in the workspace since the machine heard last. */
  private async forMachine(live: Live): Promise<Pick<ToldAnswer, 'notes' | 'now'>> {
    const at = this.at(live)
    if (!at) return {}
    const { config } = at.project
    const projectDigest = digest(JSON.stringify(config))
    const elsewhere = typeof config.costLimitUsd === 'number' ? await this.host.spentElsewhere?.(live.workspaceId, at.project, at.thread) : undefined
    const now: WorkspaceNow = {
      fields: Object.fromEntries([...THREAD_FIELDS_OF_WORKSPACE, 'pr' as const, 'endedPrs' as const].filter(key => key !== 'machine' && key !== 'worksOn' && key !== 'wantsToRemember').map(key => [key, at.thread[key] ?? null])) as Partial<ThreadRecord>,
      paused: this.host.isPaused(at.project),
      projectDigest,
      ...(elsewhere !== undefined ? { spentElsewhereUsd: Math.round(elsewhere * 100) / 100 } : {}),
    }
    now.digest = digest(JSON.stringify(now))
    const isNews = now.digest !== live.heard?.now
    if (live.heard?.project !== projectDigest) now.project = config as unknown as Record<string, unknown>
    return { ...(live.notes.waiting.length ? { notes: live.notes.first() } : {}), ...(isNews ? { now } : {}) }
  }

  /** The project or one of its threads changed here: the machines that run hear what is theirs. */
  projectChanged(projectId: string): void {
    for (const live of this.live.values()) {
      if (live.projectId !== projectId || !live.run || live.nowTimer) continue
      live.nowTimer = setTimeout(() => {
        live.nowTimer = undefined
        void this.send(live)
      }, this.timing.nowMs)
      live.nowTimer.unref?.()
    }
  }

  /**
   * Does something on the thread's machine for somebody who waits for the answer. A machine that sleeps starts for it (`wake`) and gets some
   * seconds; else this throws, `MachineStarts` when it starts now.
   */
  async doThere<T>(workspaceId: string, project: LoadedProject, threadId: string, message: MachineMessage, options: { person: Person | null; timeoutMs: number; wake: boolean }): Promise<T> {
    const live = this.liveOf(workspaceId, project, threadId)
    live.usedAt = this.now()
    const run = () => this.call<T>(live, message, { userId: options.person?.userId ?? null, timeoutMs: options.timeoutMs })
    if (options.wake && this.isHere(live)) await this.sendAll(live)
    if (this.isHere(live)) {
      try {
        return await run()
      } catch (error) {
        if (lineReason(error) !== 'asleep') throw error
        this.patchMachine(live, machine => { machine.asleep = true })
        this.fellAsleep(live)
      }
    }
    if (!options.wake) throw new LineError('asleep', 'The machine of this thread does not run')
    const isAwake = new Promise<boolean>((resolve) => {
      const awake = () => { done(true) }
      const timer = setTimeout(() => { done(false) }, this.timing.wakeMs)
      const done = (is: boolean) => {
        clearTimeout(timer)
        live.awaken.delete(awake)
        resolve(is)
      }
      live.awaken.add(awake)
    })
    this.host.log?.info(`[threads] the machine of thread ${threadId} starts again for ${message.kind === 'call' ? message.channel : message.kind}`)
    void this.wake(live)
    if (!(await isAwake)) throw new MachineStarts()
    return run()
  }

  /** Whether this workspace has a thread on a machine of its own, as far as it was looked at since its start. */
  hasAny(): boolean {
    return this.live.size > 0
  }

  /** A thread that is on a machine of its own, or waits for one, by its id alone. */
  placeOf(threadId: string): { workspaceId: string; project: LoadedProject; thread: ThreadRecord } | undefined {
    const live = this.find(threadId)
    const at = live && this.at(live)
    return live && at?.thread.machine ? { workspaceId: live.workspaceId, ...at } : undefined
  }

  /** The thread in whose checkout, on its machine, a path of the workspace is. */
  threadAt(path: string): string | undefined {
    if (!path.includes('/') && !path.includes('\\')) return undefined
    for (const live of this.live.values()) if (live.folders.some(folder => path === folder || path.startsWith(`${folder}/`) || path.startsWith(`${folder}\\`))) return live.threadId
    return undefined
  }

  /** The app of each thread of the project that its machine told of. */
  apps(projectId: string): ThreadAppStatus[] {
    return [...this.live.values()].flatMap(live => (live.projectId === projectId && live.app ? [live.app] : []))
  }

  /** Whether the machine runs, as far as the workspace knows. */
  runs(threadId: string): boolean {
    const live = this.find(threadId)
    return !!live && this.isHere(live)
  }

  private isHere(live: Live): boolean {
    const machine = this.at(live)?.thread.machine
    return !!machine?.id && !!machine.since && !machine.asleep && !machine.problem
  }

  // ─── The end of a machine ─────────────────────────────────────────────────

  /** How long the machine of a finished thread stays while nobody uses it: shortly, while a thread waits for a place. */
  private overMs(): number {
    return this.known().some(({ machine }) => machine.line) ? Math.min(this.timing.roomMs, this.timing.overMs) : this.timing.overMs
  }

  /** A finished thread that nobody uses gives its machine back: the disk stays for some hours, for whoever writes to it again. */
  private restWhenOver(live: Live): void {
    if (live.overTimer) clearTimeout(live.overTimer)
    live.overTimer = undefined
    const at = this.at(live)
    if (!at?.thread.machine?.id || !this.isOver(at.thread) || this.hasToWake(live)) return
    // Others may open its app, for which its machine starts: it sleeps until nobody may any more
    const shared = at.thread.machine.asleep && this.isShared(at.thread) ? Math.min(DAY_MS, Date.parse(at.thread.machine.sharedUntil!) - this.now()) : 0
    const wait = Math.max(at.thread.resolvedAt ? (live.heldAt ?? 0) + Math.min(RESOLVED_AGAIN_MS, this.timing.overMs) - this.now() : Math.max(shared, live.usedAt + this.overMs() - this.now()), 0)
    live.overTimer = setTimeout(() => {
      live.overTimer = undefined
      const now = this.at(live)
      if (!now || !this.isOver(now.thread) || this.hasToWake(live) || !(now.thread.resolvedAt || this.now() - live.usedAt >= this.overMs())) this.restWhenOver(live)
      else if (!this.isShared(now.thread)) void this.end(live, 'over')
      else if (now.thread.machine?.asleep) this.restWhenOver(live)
      else void this.end(live, 'stop').then(() => { if (this.at(live)?.thread.machine?.asleep) this.restWhenOver(live) })
    }, wait)
    live.overTimer.unref?.()
  }

  /** SHW-2: its app has an address that others may open. */
  private isShared({ machine, resolvedAt }: ThreadRecord): boolean {
    return !resolvedAt && !!machine?.sharedUntil && Date.parse(machine.sharedUntil) > this.now()
  }

  /** SHW-2: until when others may open the app on its machine; null: nobody may. */
  shared(workspaceId: string, project: LoadedProject, threadId: string, until: string | null): void {
    const live = this.liveOf(workspaceId, project, threadId)
    this.patchMachine(live, (machine) => {
      if (until) machine.sharedUntil = until
      else delete machine.sharedUntil
    })
    this.restWhenOver(live)
  }

  private isOver(thread: ThreadRecord): boolean {
    if (thread.running || thread.checking) return false
    return !!thread.resolvedAt || threadState(thread) === 'finished'
  }

  /** Lets the machine go, once it told everything. Nothing is handed to it meanwhile: it would go to sleep with that. */
  private async end(live: Live, how: 'stop' | 'over' | 'now'): Promise<void> {
    if (live.ending) return
    live.ending = true
    try {
      await live.sending
      await this.endNow(live, how)
    } finally {
      live.ending = false
      if (this.hasToWake(live)) this.sendSoon(live)
    }
  }

  private async endNow(live: Live, how: 'stop' | 'over' | 'now'): Promise<void> {
    const since = live.usedAt
    const { run } = live
    const id = this.at(live)?.thread.machine?.id
    if (!id) return
    let settled = false
    if (this.isHere(live)) {
      try {
        const { ok, busy, works = busy } = await this.call<{ ok?: boolean; busy?: boolean; works?: boolean }>(live, { kind: 'settle', usedWithinMs: this.overMs() }, { userId: null, timeoutMs: 120_000 })
        await Promise.all(this.chatsOf(live.threadId, live.workspaceId).map(id => this.host.chats.flushSession(id)))
        // Somebody wants something of it after all. Whoever resolves it is done with it, also where a page of it or a terminal is still open.
        const thread = this.at(live)?.thread
        const isDone = !!thread?.resolvedAt && thread.resolvedBy !== 'auto'
        if (how !== 'now' && ((isDone ? works : busy || live.usedAt !== since) || this.hasToWake(live))) {
          this.holdOn(live)
          return
        }
        settled = ok !== false
      } catch (error) {
        if (lineReason(error) !== 'asleep' && how !== 'now') {
          this.host.log?.warn(`[threads] the machine of thread ${live.threadId} goes on, it did not say that it told everything: ${words(error)}`)
          this.holdOn(live)
          return
        }
      }
    }
    try {
      await this.host.line.rest(id, how, null)
      this.patchMachine(live, (machine) => {
        machine.asleep = true
        if (settled) machine.settled = true
      })
      if (run) live.rested = { run, at: this.now() }
      this.fellAsleep(live)
      this.host.log?.info(`[threads] the machine of thread ${live.threadId} ${how === 'stop' ? 'sleeps' : 'is not needed any more'}`)
      this.host.changed(live.workspaceId, live.projectId)
    } catch (error) {
      this.host.log?.warn(`[threads] the machine of thread ${live.threadId} was not let go: ${words(error)}`)
      this.holdOn(live)
    }
  }

  /** It stays for now, and is asked again after a while. */
  private holdOn(live: Live): void {
    live.usedAt = live.heldAt = this.now()
    this.restWhenOver(live)
  }

  /** The thread was resolved, or changed its state here: its machine may go. */
  mayRest(workspaceId: string, project: LoadedProject, threadId: string): void {
    this.restWhenOver(this.liveOf(workspaceId, project, threadId))
  }

  /**
   * Everything that the machine has of the thread is here when this returns; false: it could not be asked. One that sleeps and told all
   * of it is not asked again. `wake`: another one that sleeps starts for it, and this throws `MachineStarts` when that takes long.
   */
  async settle(workspaceId: string, project: LoadedProject, threadId: string, wake = false): Promise<boolean> {
    const machine = this.at(this.liveOf(workspaceId, project, threadId))?.thread.machine
    if (!machine?.since || machine.settled) return true
    try {
      const { ok } = await this.doThere<{ ok: boolean }>(workspaceId, project, threadId, { kind: 'settle' }, { person: null, timeoutMs: 120_000, wake })
      return ok
    } catch (error) {
      if (error instanceof MachineStarts) throw error
      if (wake || lineReason(error) !== 'asleep') this.host.log?.warn(`[threads] thread ${threadId} was not fetched from its machine: ${words(error)}`)
      return false
    }
  }

  /** The thread has no machine of its own any more. */
  async leave(workspaceId: string, project: LoadedProject, threadId: string): Promise<void> {
    const live = this.liveOf(workspaceId, project, threadId)
    const id = this.at(live)?.thread.machine?.id
    this.patch(project, threadId, thread => { thread.machine = undefined })
    this.forget(live)
    if (id) await this.host.line.rest(id, 'now', null).catch((error: unknown) => { this.host.log?.warn(`[threads] the machine of thread ${threadId} was not deleted: ${words(error)}`) })
  }

  private forget(live: Live): void {
    for (const timer of [live.timer, live.nowTimer, live.overTimer]) if (timer) clearTimeout(timer)
    this.dropKitOf(live)
    live.notes.forget()
    this.live.delete(live.threadId)
    this.heard.delete(live.threadId)
  }

  // ─── Start and end of the workspace ───────────────────────────────────────

  /** After a start of the workspace: the machines that run hear that it is back, and what waited goes on. */
  async start(): Promise<void> {
    await this.host.chats.waitForSessionsLoaded()
    for (const { workspaceId, project } of this.projects()) {
      for (const thread of readThreadsIndex(project.workspaceRootPath, project.config.slug).threads) {
        if (!onOwnMachine(thread)) continue
        const live = this.liveOf(workspaceId, project, thread.id, thread)
        this.showWaiting(live)
        if (!thread.machine.id && !thread.resolvedAt && !thread.machine.since && !thread.machine.problem && !thread.machine.asleep) void this.getMachine(live)
        else if (thread.machine.since && !thread.machine.asleep) {
          live.failures = 1
          void this.send(live)
          this.lookSoon()
        } else if (this.hasToWake(live)) this.sendSoon(live)
        else if (thread.machine.id && !thread.machine.since) this.lookSoon()
        else if (thread.machine.sharedUntil) this.restWhenOver(live)
      }
    }
  }

  close(): void {
    this.closed = true
    if (this.look) clearTimeout(this.look)
    for (const live of this.live.values()) for (const timer of [live.timer, live.nowTimer, live.overTimer]) if (timer) clearTimeout(timer)
  }

  // ─── Records ──────────────────────────────────────────────────────────────

  private liveOf(workspaceId: string, project: LoadedProject, threadId: string, thread?: ThreadRecord): Live {
    const known = this.live.get(threadId)
    if (known) return known
    const live: Live = {
      workspaceId, projectId: project.config.id, threadId, notes: new NotesForMachine(project.workspaceRootPath, project.config.slug, threadId),
      queue: Promise.resolve(), failures: 0, asking: false, awaken: new Set(), shown: new Set(), usedAt: this.now(), folders: [],
    }
    this.live.set(threadId, live)
    live.folders = foldersOf(thread ?? this.at(live)?.thread)
    return live
  }

  private readonly unknownUntil = new Map<string, number>()
  /** The thread by its id alone, as a machine names it: every project of the workspace is looked at when this process has not seen it. */
  private find(threadId: string): Live | undefined {
    return this.live.get(threadId) ?? this.search(threadId)
  }

  private search(threadId: string): Live | undefined {
    if ((this.unknownUntil.get(threadId) ?? 0) > this.now()) return undefined
    for (const { workspaceId, project } of this.projects()) {
      const thread = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.find(th => th.id === threadId)
      if (thread?.machine) return this.liveOf(workspaceId, project, threadId)
    }
    this.unknownUntil.set(threadId, this.now() + 5_000)
    return undefined
  }

  /** Every project of the workspaces here. */
  projects: () => Array<{ workspaceId: string; project: LoadedProject }> = () => []

  private at(live: Live): { project: LoadedProject; thread: ThreadRecord } | undefined {
    try {
      const project = this.host.resolve(live.workspaceId, live.projectId)
      const thread = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.find(th => th.id === live.threadId)
      return thread && { project, thread }
    } catch {
      return undefined
    }
  }

  private patch(project: LoadedProject, threadId: string, change: (thread: ThreadRecord) => void): void {
    updateThreads(project.workspaceRootPath, project.config.slug, threads => {
      const thread = threads.find(th => th.id === threadId)
      if (thread) change(thread)
    })
  }

  private patchMachine(live: Live, change: (machine: ThreadMachineRecord) => void): void {
    const at = this.at(live)
    if (at) this.patch(at.project, live.threadId, thread => { if (thread.machine) change(thread.machine) })
  }
}

const foldersOf = (thread: ThreadRecord | undefined): string[] =>
  [thread?.worktreeRemovedAt ? undefined : thread?.worktree, ...(thread?.repos ?? []).filter(repo => !repo.removedAt).map(repo => repo.worktree)].filter((folder): folder is string => !!folder)

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const digest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)
const isOpen = (pr: ThreadPr | undefined): boolean => pr?.state === 'open' || pr?.state === 'draft'

/** The machine finds the pull request; from then on the workspace watches it, and knows more of it. */
function pullRequestOfBoth(mine: ThreadPr | undefined, told: ThreadPr | undefined): ThreadPr | undefined {
  if (!told) return mine
  return mine?.number === told.number && mine.repo === told.repo ? mine : told
}

/** What a note says in one of the thread's chats, before it is there: a person's words, or a message that was sent to the chat. */
function messageOf(note: Note, main: string): { chat: string; message: Message } | undefined {
  const message = (content: string, id: string, more: Partial<Message>): Message => ({ id, role: 'user', content, timestamp: Date.parse(note.at), isQueued: true, sentAs: note.id, ...more })
  if (note.do === 'person') {
    const { author, replyTo, outside } = note.extra ?? {}
    return { chat: main, message: message(note.text, note.id, { ...(author ? { author } : {}), ...(replyTo ? { replyTo } : {}), ...(outside ? { outside } : {}) } as Partial<Message>) }
  }
  if (note.do !== 'call' || note.channel !== SEND_MESSAGE) return undefined
  const [chat, text, , stored, options] = note.args as [string, string, unknown, StoredAttachment[] | undefined, SendMessageOptions | undefined]
  if (options?.hidden) return undefined
  return {
    chat,
    message: message(text, options?.optimisticMessageId ?? note.id, {
      ...(stored?.length ? { attachments: stored } : {}), ...(options?.badges ? { badges: options.badges } : {}), ...(options?.sender ? { sender: options.sender } : {}),
      ...(options?.author ? { author: options.author } : {}), ...(options?.replyTo ? { replyTo: options.replyTo } : {}),
    } as Partial<Message>),
  }
}
