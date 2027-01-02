/**
 * The machine's side of a thread that works on a machine of its own (MCH-2, issue #2327; the messages are in protocol.ts).
 *
 * The thread runs here as any thread runs: the whole engine is here, for this one thread. `bringThread` gets what it needs before the engine
 * starts. `ThreadGuest` then tells the workspace what changes, in one order: a message says what the record and the chats are now, and only
 * then what happened, so whoever reads the chat in the workspace after an event finds at least what the event says. And it does what the
 * workspace hands on, one note after another, each once.
 */
import { AsyncLocalStorage } from 'async_hooks'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, rmSync } from 'fs'
import { mkdir, open, readdir, rename, rm } from 'fs/promises'
import { dirname, join } from 'path'
import { listProjectMemoryEntries } from '@nexgile/shared/memory'
import { getProjectPath, loadProjectById, readProjectUsageRecords, keepOneProjectUsageRecord, saveProjectConfig, type LoadedProject } from '@nexgile/shared/projects'
import { readProjectChat, readThreadsIndex, updateThreadsIndex, type ThreadRecord, type ThreadReport } from '@nexgile/shared/threads'
import { RPC_CHANNELS, type SendMessageOptions } from '@nexgile/shared/protocol'
import type { FileAttachment } from '@nexgile/shared/utils'
import { readStoredAttachment } from '../../handlers/allowed-files'
import { ThreadReviewGit } from '../review'
import type { ThreadAppStatus } from '@nexgile/shared/threads/apps'
import { endsOfBoth } from '@nexgile/shared/threads/ended-requests'
import type { ThreadRunnerSessions } from '../runner'
import { ToldChats, type FarChats } from './chats'
import { filesChanged, inside, stampsOf, type FilePlaces } from './files'
import type { GuestThreadRunner } from './guest-runner'
import { placeKit, type KitPlaces } from './kit'
import { lineReason, type MachineLine } from './line'
import { ArrivingPack, partOf, writePack, type PackEntry } from './pack'
import { FILE_PART_BYTES, fitsTheLine, type CallAnswer, type FarEvent, type FarFile, type FilesAnswer, type Happening, type HelloAnswer, type HomeMessage, type MachineMessage, type NotKnown, type Note, type NotesAnswer, type Person, type SignIn, type ToldAnswer, type WorkspaceNow } from './protocol'
import { GuestState } from './state'
import { translated, translator, type Translator } from './translate'
import { checkoutsOf, commitsOf, packWork } from './work'

/** What the project's other chats cost is one record of its usage here. */
const ELSEWHERE = 'elsewhere'

export interface GuestTiming {
  /** What changes in this time is told together. */
  gatherMs: number
  /** How often old messages of a chat are compared too. */
  wholeMs: number
  /** How often the files are looked at while the thread works. */
  filesMs: number
  /** How often the app is looked at while it runs. */
  appMs: number
  /** How long after a message that did not arrive it is told again. */
  againMs: readonly number[]
}

const TIMING: GuestTiming = { gatherMs: 150, wholeMs: 5_000, filesMs: 10_000, appMs: 2_000, againMs: [1_000, 2_000, 5_000, 15_000, 30_000] }
/** Events that wait for the workspace: beyond this the pages there read the chat again instead. */
const EVENTS_KEPT = 5_000
const EVENTS_CHARS_KEPT = 4 * 1024 * 1024
const LINE_MS = 60_000
/** Paths of files that go with a message, in its text or beside it. */
const FILES_OF_MESSAGES = /\/[^\s"'`<>|*?]*\/(?:sessions\/[\w-]+\/attachments|threads\/pasted)\/[^\n"'`<>|*?]+/g

type Log = { info(message: string): void; warn(message: string): void }

// ─── Before the engine ───────────────────────────────────────────────────────

/**
 * The thread is on this machine when this returns, with the workspace's settings of today. Undefined: the workspace has no thread for this
 * machine. It asks until the workspace answers; `isOver` ends that.
 */
export async function bringThread(options: { line: MachineLine; places: KitPlaces; stateFile: string; run: string; browserFolder: string; isOver: () => boolean; againMs?: readonly number[]; log?: Log }): Promise<{ state: GuestState; answer: Extract<HelloAnswer, { kind: 'ok' }> } | undefined> {
  const { line, places, stateFile, run, log } = options
  let state = GuestState.read(stateFile)
  for (let attempt = 0; !options.isOver(); attempt++) {
    try {
      const answer = await line.home({
        kind: 'hello', run, done: state?.now.done ?? 0, hasThread: !!state, dataFolder: places.dataFolder,
        ...(state ? { kit: state.now.kit, ...(state.now.heard ? { heard: state.now.heard } : {}) } : {}),
      }, { wake: true, timeoutMs: 5 * LINE_MS }) as HelloAnswer
      if (answer.kind === 'not_known') return undefined
      if (answer.kit) {
        const { kit } = answer
        const arriving = new ArrivingPack(join(places.configDir, 'thread-kit'))
        let file: string | null = null
        for (let part = 0; part < kit.parts; part++) {
          const { data } = await line.home({ kind: 'kit', id: kit.id, part }, { wake: true, timeoutMs: LINE_MS }) as { data: string }
          file = await arriving.take({ id: kit.id, part, parts: kit.parts, digest: kit.digest, data })
        }
        const workspaceRoot = await placeKit(file!, kit, places)
        arriving.drop(kit.id)
        if (state) state.change({ kit: kit.id })
        else state = await firstState(stateFile, workspaceRoot, answer, options)
        log?.info(`[threads] thread ${kit.thread.threadId} is on this machine (${kit.bytes} bytes)`)
      }
      if (!state) throw new Error('The workspace sent no thread')
      return { state, answer }
    } catch (error) {
      log?.warn(`[threads] the thread of this machine is not here yet: ${words(error)}`)
      const again = options.againMs ?? TIMING.againMs
      await new Promise(resolve => { setTimeout(resolve, again[Math.min(attempt, again.length - 1)]) })
    }
  }
  return undefined
}

async function firstState(stateFile: string, workspaceRoot: string, answer: Extract<HelloAnswer, { kind: 'ok' }>, options: { browserFolder: string }): Promise<GuestState> {
  const { id, dataFolder, thread } = answer.kit!
  const project = loadProjectById(workspaceRoot, thread.projectId)
  if (!project) throw new Error('The workstream of the thread did not come with it')
  const record = readThreadsIndex(workspaceRoot, thread.slug).threads.find(th => th.id === thread.threadId)
  const folders = record ? [record.folder || project.config.workingDirectory || '', ...(record.repoFolders ?? []), ...(record.repos ?? []).map(repo => repo.folder)].filter(Boolean) : []
  const work: Record<string, { has: string[] }> = {}
  for (const folder of new Set(folders)) if (existsSync(folder)) work[folder] = { has: await commitsOf(folder) }
  const chats = existsSync(join(workspaceRoot, 'sessions')) ? await sessionFolders(workspaceRoot) : []
  return GuestState.begin(stateFile, {
    version: 1, ...thread, workspaceRoot, kit: id, homeFolder: dataFolder, notes: [], happenings: [],
    ...(record?.lastReport ? { reportedAt: record.lastReport.at } : {}), ...(record?.budget?.ask ? { budgetAt: record.budget.ask.at } : {}),
    entries: readProjectChat(workspaceRoot, thread.slug).map(entry => entry.id),
    memory: listProjectMemoryEntries(workspaceRoot, thread.slug).map(entry => entry.id),
    usageAt: 0,
    files: stampsOf({ workspaceRoot, slug: thread.slug, browserFolder: options.browserFolder, threadId: thread.threadId }, chats),
    work,
  })
}

async function sessionFolders(workspaceRoot: string): Promise<string[]> {
  return (await readdir(join(workspaceRoot, 'sessions'), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)
}

// ─── One message, once ───────────────────────────────────────────────────────

interface Sending { name?: string; accepted: (is: boolean) => void }
const sending = new AsyncLocalStorage<Sending>()

/**
 * The sessions as the thread's runner sees them here: the first message that a note sends into the thread's chat has the note's name
 * (`Message.sentAs`). So a note that is done again after a stop of the machine finds that it was sent.
 */
export function sessionsWithNames<S extends Pick<ThreadRunnerSessions, 'sendMessage'>>(sessions: S): S {
  const sendMessage: ThreadRunnerSessions['sendMessage'] = (sessionId, message, attachments, storedAttachments, options, existingMessageId, isAuthRetry, onAck, rpcContext) => {
    const note = sending.getStore()
    const name = note?.name
    if (!note || !name || message === '/compact') return sessions.sendMessage(sessionId, message, attachments, storedAttachments, options, existingMessageId, isAuthRetry, onAck, rpcContext)
    note.name = undefined
    const named: SendMessageOptions = { ...options, sentAs: name, optimisticMessageId: options?.optimisticMessageId ?? name }
    const sent = sessions.sendMessage(sessionId, message, attachments, storedAttachments, named, existingMessageId, isAuthRetry, (id, outcome) => {
      note.accepted(true)
      onAck?.(id, outcome)
    }, rpcContext)
    void sent.then(() => { note.accepted(true) }, () => { note.accepted(false) })
    return sent
  }
  return new Proxy(sessions, {
    get(target, key) {
      if (key === 'sendMessage') return sendMessage
      const value = Reflect.get(target, key, target) as unknown
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}

// ─── The thread, told and written to ─────────────────────────────────────────

export interface GuestHost {
  line: MachineLine
  run: string
  chats: FarChats
  runner(): GuestThreadRunner
  /** A page's call, answered by the engine here as if the page were connected: `client` names it. */
  call(input: { client: string; /** Null: the workspace itself. */ as: Person | null; channel: string; args: unknown[]; timeoutMs: number }): Promise<unknown>
  /** These pages are gone. */
  left(clients: readonly string[]): void
  /** The workspace started again: its pages are others, and it knows nothing of what runs here. */
  newHome?(): void
  /** Somebody asked for a change of a cloud run: its next round (`ThreadsService`). */
  round(threadId: string, note: Extract<Note, { do: 'round' }>): Promise<void>
  /** The settings of the project changed. */
  projectChanged(): void | Promise<void>
  /** The folder of the data here. */
  dataFolder: string
  /** The chat of the thread has its title. */
  rename(sessionId: string, title: string): Promise<void>
  /** The files that the browser kept, by chat. */
  browserFolder: string
  scratch: string
  timing?: Partial<GuestTiming>
  /** Whether something runs here that the workspace does not see in the thread: a terminal, an app; or somebody used it within this time. */
  isBusy?(usedWithinMs?: number): boolean
  log?: Log
  /** SHW-2: what the runner says of the app on a port, for one of its chats (`previews:describe`). */
  describeApp?(input: { port: number; sessionId?: string }): Promise<unknown>
  /** The workspace does not know this machine any more. */
  notKnown?(): void
}

export class ThreadGuest {
  private readonly told: ToldChats
  private readonly timing: GuestTiming
  private readonly review: ThreadReviewGit
  private readonly places: FilePlaces
  private home: string | undefined
  private record = ''
  private chatIds = ''
  private events: FarEvent[] = []
  private eventChars = 0
  private hasGap = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private filesTimer: ReturnType<typeof setTimeout> | null = null
  private telling: Promise<boolean> | null = null
  private isWanted = false
  private failures = 0
  private wholeAt = 0
  private isClosed = false
  private wasAsked = false
  /** The app as it was told last. */
  private app = 'null'
  private looksAtApp = true
  /** The try whose film was sent last. */
  private film = ''
  private handing: Promise<unknown> = Promise.resolve()
  private doing = false
  private readonly line: MachineLine
  private readonly paths: Translator

  constructor(private readonly host: GuestHost, private readonly state: GuestState) {
    this.paths = translator(host.dataFolder, state.now.homeFolder)
    this.line = translated(host.line, this.paths)
    this.timing = { ...TIMING, ...host.timing }
    this.told = new ToldChats(host.chats, state.now.workspaceId)
    this.review = new ThreadReviewGit()
    this.places = { workspaceRoot: state.now.workspaceRoot, slug: state.now.slug, browserFolder: host.browserFolder, threadId: state.now.threadId }
  }

  get threadId(): string {
    return this.state.now.threadId
  }

  get workspaceId(): string {
    return this.state.now.workspaceId
  }

  /** The engine runs: what was left open goes on, and the thread starts or is taken up. */
  async start(given: Extract<HelloAnswer, { kind: 'ok' }>): Promise<void> {
    const answer = this.paths.toHere(given)
    const { workspaceId, projectId } = this.state.now
    this.home = answer.home
    // What the last run wrote and could not tell any more is told from the disk. A chat that is not read yet is left out of what is told
    await this.host.chats.waitForSessionsLoaded()
    for (const id of this.host.chats.sessionIdsOf(this.workspaceId)) {
      // One of a thread that had a machine before came as the workspace has it, as a chat that is elsewhere: it is here now
      await this.host.chats.keepFarSession(id)
      await this.host.chats.getSession(id)
    }
    if (answer.now) await this.takeNow(answer.now)
    await this.host.runner().schedule(workspaceId, projectId)
    // What ended while nobody could be told
    this.reportAgain()
    this.takeNotes(answer.notes ?? [])
    this.soon()
    this.filesSoon()
  }

  // ─── What it tells ─────────────────────────────────────────────────────────

  /** Something of the thread changed. */
  changed(): void {
    this.looksAtApp = true
    this.soon()
  }

  /** An event for the pages. */
  push(event: FarEvent): void {
    if (this.isClosed) return
    const chars = JSON.stringify(event.args).length
    if (this.events.length >= EVENTS_KEPT || this.eventChars + chars > EVENTS_CHARS_KEPT) {
      this.events = []
      this.eventChars = 0
      this.hasGap = true
    }
    this.events.push(event)
    this.eventChars += chars
    this.soon()
  }

  private soon(): void {
    this.isWanted = true
    if (this.timer || this.telling || this.isClosed) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.tell()
    }, this.failures ? this.timing.againMs[Math.min(this.failures, this.timing.againMs.length) - 1]! : this.timing.gatherMs)
  }

  /** Tells what changed. False: the workspace did not hear it. */
  private tell(): Promise<boolean> {
    if (this.telling) return this.telling
    this.isWanted = false
    const telling = this.tellNow().finally(() => {
      this.telling = null
      if (this.isWanted) this.soon()
    })
    this.telling = telling
    return telling
  }

  /** All that is new now is in the workspace when this returns true. */
  async flush(isWhole = false): Promise<boolean> {
    if (isWhole) this.wholeAt = 0
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    // One that is under way may have looked before the last change
    if (this.telling) await this.telling
    for (let i = 0; i < 200; i++) {
      if (!(await this.tell())) return false
      if (this.told.isTold() && !this.isWanted) return true
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
    }
    return true
  }

  private async tellNow(): Promise<boolean> {
    await this.sendFilm()
    // Before the rest: from here to the events nothing else runs, so no event says more than the chat that it goes with
    const app = await this.appNow()
    const { threadId, workspaceRoot: root, slug, done, heard, happenings, entries: known, usageAt } = this.state.now
    const isWhole = Date.now() - this.wholeAt >= this.timing.wholeMs
    const record = readThreadsIndex(root, slug).threads.find(th => th.id === threadId)
    const recordText = record ? JSON.stringify(record) : ''
    const chats = this.told.news(isWhole)
    const ids = this.host.chats.sessionIdsOf(this.workspaceId)
    const entries = readProjectChat(root, slug).filter(entry => !known.includes(entry.id) && 'threadId' in entry && entry.threadId === threadId)
    const usage = readProjectUsageRecords(getProjectPath(root, slug)).filter(row => row.sessionId !== ELSEWHERE && row.ts > usageAt)
    const events = this.events
    const chars = this.eventChars
    const isNews = app !== this.app || recordText !== this.record || chats.length > 0 || ids.join() !== this.chatIds || entries.length > 0 || usage.length > 0 || happenings.length > 0 || events.length > 0
    if (isWhole) this.wholeAt = Date.now()
    if (!isNews) return true
    this.events = []
    this.eventChars = 0
    const message: HomeMessage = {
      kind: 'told', run: this.host.run, done, ...(heard ? { heard } : {}),
      ...(record && recordText !== this.record ? { record } : {}),
      ...(entries.length ? { entries } : {}),
      ...(chats.length ? { chats } : {}),
      ...(ids.join() !== this.chatIds ? { chatIds: ids } : {}),
      ...(usage.length ? { usage } : {}),
      ...(happenings.length ? { happenings: [...happenings] } : {}),
      ...(app !== this.app ? { app: JSON.parse(app) as ThreadAppStatus | null } : {}),
      ...(this.hasGap ? { hasGap: true } : {}),
      ...(events.length ? { events } : {}),
    }
    const hasQuestion = !!record?.needsYou || !!record?.budget?.ask
    // The workspace may sleep while the thread works. It wakes for a report, and for a question
    const wake = happenings.length > 0 || (hasQuestion && !this.wasAsked)
    try {
      const answer = await this.line.home(message, { wake, timeoutMs: LINE_MS }) as ToldAnswer | NotKnown
      if (answer.kind === 'not_known') {
        this.isClosed = true
        this.host.notKnown?.()
        return false
      }
      this.failures = 0
      this.hasGap = false
      this.wasAsked = hasQuestion
      this.record = recordText
      this.app = app
      this.chatIds = ids.join()
      this.told.said(answer.again)
      if (entries.length || usage.length || happenings.length) {
        const said = new Set(happenings.map(happening => happening.id))
        this.state.change({
          entries: [...known, ...entries.map(entry => entry.id)], usageAt: Math.max(usageAt, ...usage.map(row => row.ts)),
          happenings: this.state.now.happenings.filter(happening => !said.has(happening.id)),
        })
      }
      this.heardFrom(answer.home)
      if (answer.wantsRecord) this.record = ''
      if (answer.wantsRecord || answer.again?.length || !this.told.isTold()) this.isWanted = true
      if (answer.now) await this.takeNow(answer.now)
      this.takeNotes(answer.notes ?? [])
      return true
    } catch (error) {
      this.failures++
      this.isWanted = true
      if (lineReason(error) === 'asleep') {
        // Nobody looks: a page that is opened later reads the chat
        this.hasGap = false
      } else {
        this.host.log?.warn(`[threads] the workspace was not told: ${words(error)}`)
        // They are told with the next message, before what came meanwhile
        if (this.events.length + events.length <= EVENTS_KEPT && this.eventChars + chars <= EVENTS_CHARS_KEPT) {
          this.events = [...events, ...this.events]
          this.eventChars += chars
        } else this.hasGap = true
      }
      return false
    }
  }

  /** The film of a try is in the workspace before the record that names it: the workspace sends it on at once. */
  private async sendFilm(): Promise<void> {
    const thread = this.thread()
    const tryOut = thread?.runSteps?.tryOut
    const film = tryOut?.film ? JSON.stringify(tryOut) : ''
    if (film === this.film) return
    try {
      // The workspace wakes for it when it wakes for what is told next
      if (film) await this.inTurn(() => this.sendFiles(false, !!thread?.needsYou && !this.wasAsked))
      this.film = film
    } catch { /* the next message tries again */ }
  }

  /** The thread's app as it is now. While it runs it is looked at again: what it writes is on the thread's card. */
  private async appNow(): Promise<string> {
    if (!this.looksAtApp) return this.app
    this.looksAtApp = false
    const { workspaceId, projectId, threadId } = this.state.now
    const app = (await this.host.runner().appStatuses(workspaceId, projectId).catch(() => [])).find(one => one.threadId === threadId)
    if (app?.running && !this.isClosed) {
      setTimeout(() => { this.changed() }, this.timing.appMs).unref?.()
    }
    return JSON.stringify(app ?? null)
  }

  /** Another run of the workspace has what was on its disk, and that may be less than what it said yes to. */
  private heardFrom(home: string): void {
    if (this.home === home) return
    this.home = home
    this.told.startOver()
    this.record = ''
    this.chatIds = ''
    this.app = 'null'
    this.looksAtApp = true
    this.host.newHome?.()
    this.isWanted = true
  }

  // ─── What happens once ─────────────────────────────────────────────────────

  /** The thread reported (`ThreadRunnerHost.onReport`). Its files and its work are in the workspace before anybody is told. */
  reported(thread: ThreadRecord, report: ThreadReport): void {
    const at = thread.lastReport?.at ?? new Date().toISOString()
    this.inTurn(async () => {
      if (this.state.now.reportedAt === at) return
      const { workspaceId, projectId } = this.state.now
      const nothingChanged = await this.host.runner().leftNoChange(workspaceId, projectId, thread.id).catch(() => false)
      await this.handOver().catch((error: unknown) => { this.host.log?.warn(`[threads] the work of the thread was not handed over: ${words(error)}`) })
      this.happened({ id: `report:${at}`, at, kind: 'report', report: this.reportNow(at) ?? report, nothingChanged }, { reportedAt: at })
    })
  }

  private reportNow(at: string): ThreadReport | undefined {
    const last = this.thread()?.lastReport
    return last?.at === at ? last.report : undefined
  }

  /** What the coordinator is told about the thread (`ThreadRunnerHost.onThreadEvent`). */
  event(type: string, text: string, quiet?: boolean): void {
    const ask = type === 'budget_reached' ? this.thread()?.budget?.ask?.at : undefined
    this.happened({ id: ask ? `budget:${ask}` : randomUUID(), at: new Date().toISOString(), kind: 'event', type, text, ...(quiet ? { quiet } : {}) }, ask ? { budgetAt: ask } : {})
  }

  private happened(happening: Happening, also: { reportedAt?: string; budgetAt?: string } = {}): void {
    const { happenings } = this.state.now
    this.state.change({ ...also, happenings: [...happenings.filter(h => h.id !== happening.id), happening] })
    this.soon()
  }

  /** A report or a question of the time before this start that nobody was told. */
  private reportAgain(): void {
    const thread = this.thread()
    if (!thread) return
    const { reportedAt, budgetAt } = this.state.now
    if (thread.lastReport && thread.lastReport.at !== reportedAt && !thread.running) this.reported(thread, thread.lastReport.report)
    if (thread.budget?.ask && thread.budget.ask.at !== budgetAt) this.event('budget_reached', `"${thread.title}" reached its budget and stopped. The person is asked to approve more or to stop it; only the person's answer moves a budget.`)
  }

  private thread(): ThreadRecord | undefined {
    const { workspaceRoot, slug, threadId } = this.state.now
    return readThreadsIndex(workspaceRoot, slug).threads.find(th => th.id === threadId)
  }

  private project(): LoadedProject | null {
    return loadProjectById(this.state.now.workspaceRoot, this.state.now.projectId)
  }

  // ─── Files and work ────────────────────────────────────────────────────────

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.handing.then(work, work)
    this.handing = next.catch((error: unknown) => { this.host.log?.warn(`[threads] ${words(error)}`) })
    return next
  }

  private filesSoon(): void {
    if (this.isClosed || this.filesTimer) return
    this.filesTimer = setTimeout(() => {
      this.filesTimer = null
      void this.inTurn(() => this.sendFiles(false)).catch(() => undefined).finally(() => { this.filesSoon() })
    }, this.timing.filesMs)
    this.filesTimer.unref?.()
  }

  /** The files and the work of the thread are in the workspace when this returns. */
  private async handOver(): Promise<void> {
    await this.sendFiles(true)
  }

  private async sendFiles(withWork: boolean, wake = withWork): Promise<void> {
    this.tellMemory()
    const { entries, stamps } = filesChanged(this.places, this.host.chats.sessionIdsOf(this.workspaceId), this.state.now.files)
    const work = withWork ? await this.workNow() : []
    if (!entries.length && !work.length) return
    const again = await this.sendPack([...entries, ...work.map(w => w.entry)], wake)
    const next = { ...this.state.now.work }
    for (const { folder, state, commits } of work) if (!again.includes(folder)) next[folder] = { state, has: [...new Set([...(next[folder]?.has ?? []), ...commits])].slice(-200) }
    this.state.change({ files: { ...this.state.now.files, ...stamps }, work: next })
    if (again.length) {
      // The workspace does not have what the work builds on: it gets all of the branch
      for (const folder of again) next[folder] = { has: [] }
      this.state.change({ work: next })
      const whole = (await this.workNow()).filter(w => again.includes(w.folder))
      if ((await this.sendPack(whole.map(w => w.entry), true)).length) throw new Error('the workspace could not take the branch')
      for (const { folder, state, commits } of whole) next[folder] = { state, has: commits }
      this.state.change({ work: next })
    }
  }

  private async workNow(): Promise<Array<{ entry: PackEntry<FarFile>; folder: string; state: string; commits: string[] }>> {
    const thread = this.thread()
    if (!thread) return []
    mkdirSync(this.host.scratch, { recursive: true })
    const out: Array<{ entry: PackEntry<FarFile>; folder: string; state: string; commits: string[] }> = []
    for (const [index, checkout] of checkoutsOf(thread, this.project()?.config.workingDirectory ?? '').entries()) {
      if (!existsSync(checkout.worktree)) continue
      const known = this.state.now.work[checkout.folder]
      const packed = await packWork({ checkout, threadId: thread.id, has: known?.has ?? [], last: known?.state, file: join(this.host.scratch, `work-${index}.bundle`), review: this.review, log: line => { this.host.log?.warn(`[threads] ${line}`) } })
      if (!packed) continue
      const { head, file, state } = packed
      const told = this.paths.toHome(head)
      out.push({ entry: file ? { head: told, file } : { head: told, text: '' }, folder: checkout.folder, state, commits: [head.commit, head.changes, head.turn].filter((c): c is string => !!c) })
    }
    return out
  }

  /** The repositories whose whole branch the workspace asks for. */
  private async sendPack(entries: PackEntry<FarFile>[], wake: boolean): Promise<string[]> {
    const id = randomUUID()
    const file = join(this.host.scratch, `${id}.pack`)
    try {
      const pack = await writePack(file, entries)
      let again: string[] = []
      for (let part = 0; part < pack.parts; part++) {
        const message: HomeMessage = { kind: 'files', id, part, parts: pack.parts, digest: pack.digest, data: partOf(file, part) }
        for (let attempt = 0; ; attempt++) {
          try {
            const answer = await this.line.home(message, { wake, timeoutMs: 5 * LINE_MS }) as FilesAnswer | NotKnown
            if (answer.kind === 'not_known') throw new Error('the workspace does not know this machine')
            again = answer.again ?? []
            break
          } catch (error) {
            // What the workspace refuses it refuses again
            const reason = lineReason(error)
            if (this.isClosed || attempt >= (reason === 'refused' ? 1 : 5) || (reason === 'asleep' && !wake)) throw error
            await new Promise(resolve => { setTimeout(resolve, this.timing.againMs[Math.min(attempt, this.timing.againMs.length - 1)]) })
          }
        }
      }
      return again
    } finally {
      rmSync(file, { force: true })
    }
  }

  /** What the thread wrote into the memory of its workstream is a proposal in the workspace. */
  private tellMemory(): void {
    const { workspaceRoot, slug, memory } = this.state.now
    const known = new Set(memory)
    const fresh = listProjectMemoryEntries(workspaceRoot, slug).filter(entry => !known.has(entry.id))
    if (!fresh.length) return
    const at = new Date().toISOString()
    this.state.change({
      memory: [...memory, ...fresh.map(entry => entry.id)],
      happenings: [...this.state.now.happenings, ...fresh.map((entry): Happening => ({ id: `memory:${entry.id}`, at, kind: 'memory', heading: entry.title, text: entry.content }))],
    })
    this.soon()
  }

  // ─── What the workspace hands on ───────────────────────────────────────────

  /** A message of the workspace (`machine:thread`). */
  async take(given: MachineMessage): Promise<unknown> {
    return this.paths.toHome(await this.answer(this.paths.toHere(given)))
  }

  private async answer(message: MachineMessage): Promise<unknown> {
    switch (message.kind) {
      case 'notes': {
        this.heardFrom(message.home)
        this.takeNotes(message.notes)
        if (message.now) await this.takeNow(message.now)
        this.failures = 0
        if (this.isWanted) void this.tell()
        const { done, heard } = this.state.now
        return { done, ...(heard ? { heard } : {}) } satisfies NotesAnswer
      }
      case 'call': return this.call(message)
      case 'settle': {
        await this.inTurn(() => this.handOver())
        const isTold = await this.flush(true)
        const thread = this.thread()
        const works = !!thread?.running || this.doing || this.state.now.notes.length > 0
        return { ok: isTold, works, busy: works || (this.host.isBusy?.(message.usedWithinMs) ?? false) }
      }
      case 'left':
        this.host.left(message.clients)
        return {}
      case 'app': {
        const sessionId = this.thread()?.sessionId
        return (await this.host.describeApp?.({ port: message.port, ...(sessionId ? { sessionId } : {}) })) ?? null
      }
    }
  }

  private async call({ client, as, channel, args, timeoutMs }: Extract<MachineMessage, { kind: 'call' }>): Promise<CallAnswer> {
    let answer: CallAnswer
    try {
      const result = await this.host.call({ client, as, channel, args, timeoutMs })
      fitsTheLine(result)
      answer = { ok: true, result }
    } catch (error) {
      const { code, data } = error as { code?: unknown; data?: unknown }
      answer = { ok: false, error: { message: words(error), ...(typeof code === 'string' ? { code } : {}), ...(data !== undefined ? { data } : {}) } }
    }
    // Who made the call reads the chat in the workspace next
    await this.flush()
    return answer
  }

  private takeNotes(notes: readonly Note[]): void {
    const { done, notes: waiting } = this.state.now
    const last = waiting.at(-1)?.n ?? done
    const fresh = notes.filter(note => note.n > last)
    if (fresh.length) this.state.change({ notes: [...waiting, ...fresh] })
    void this.doNotes()
  }

  private async doNotes(): Promise<void> {
    if (this.doing || this.isClosed) return
    this.doing = true
    try {
      for (let note = this.state.now.notes[0]; note && !this.isClosed; note = this.state.now.notes[0]) {
        try {
          await this.doNote(note)
        } catch (error) {
          this.host.log?.warn(`[threads] what the workspace handed on (${note.do}) was not done: ${words(error)}`)
        }
        this.state.change({ done: note.n, notes: this.state.now.notes.slice(1) })
        this.soon()
      }
    } finally {
      this.doing = false
    }
  }

  private isFirstNote = true

  private async doNote(note: Note): Promise<void> {
    const runner = this.host.runner()
    const { workspaceId, projectId, threadId } = this.state.now
    // The first one of this run may have been under way when the machine stopped
    const mayBeDone = this.isFirstNote
    this.isFirstNote = false
    if (mayBeDone && (await this.wasSent(note.id) || runner.isHeld(workspaceId, projectId, threadId, note))) return
    const words = note.do === 'person' ? note.text : note.do === 'call' && note.channel === SEND_MESSAGE ? note.args[1] : undefined
    if (mayBeDone && typeof words === 'string') runner.takeBackSaid(workspaceId, projectId, threadId, words, note.at)
    let accepted!: () => void
    const isAccepted = new Promise<void>((resolve) => { accepted = resolve })
    const store: Sending = { name: note.id, accepted: () => { accepted() } }
    await sending.run(store, async () => {
      await this.fetchFilesOf(note)
      if (note.do === 'call') {
        const sends = note.channel === SEND_MESSAGE
        // The message has the note's name itself: nothing else that is sent meanwhile takes it
        if (sends) store.name = undefined
        try {
          await this.host.call({ client: 'home', as: note.as, channel: note.channel, args: sends ? await namedSend(note) : note.args, timeoutMs: 120_000 })
        } catch (error) {
          if (sends) this.notTaken(note, error)
          throw error
        } finally {
          accepted()
        }
        await runner.handed(threadId)
      } else if (note.do === 'round') await this.host.round(threadId, note)
      else await runner.doNote(workspaceId, projectId, threadId, note)
    })
    // Its message is on the disk before the note counts as done
    if (!store.name) await isAccepted
  }

  /** The chat did not take a message of a person: its page says why, and the words wait for the thread's next turn. */
  private notTaken(note: Extract<Note, { do: 'call' }>, error: unknown): void {
    const [chat, text, , , options] = note.args as [string, string, unknown, unknown, SendMessageOptions | null]
    this.push({ channel: RPC_CHANNELS.sessions.EVENT, args: [{ type: 'error', sessionId: chat, error: words(error) }] })
    const { workspaceId, projectId, threadId } = this.state.now
    if (note.as && !text.startsWith('/') && this.thread()?.sessionId === chat) this.host.runner().keepWords(workspaceId, projectId, threadId, text, options?.replyTo?.text)
  }

  /** Whether a chat of the thread has the message of this note. */
  private async wasSent(name: string): Promise<boolean> {
    const { chats } = this.host
    for (const id of chats.sessionIdsOf(this.workspaceId)) {
      // After a start its messages are on the disk alone
      await chats.getSession(id)
      if (chats.sessionPicture(id)?.messages.some(message => message.sentAs === name)) return true
    }
    return false
  }

  /** The files that a message names are in the workspace: those that were sent with it, and those that were pasted. */
  private async fetchFilesOf(note: Note): Promise<void> {
    const { workspaceRoot: root } = this.state.now
    const names = new Set<string>()
    const look = (value: unknown): void => {
      if (typeof value === 'string') for (const [path] of value.matchAll(FILES_OF_MESSAGES)) names.add(path)
      else if (value && typeof value === 'object') for (const inner of Object.values(value)) look(inner)
    }
    look(note)
    for (const name of names) if (name.startsWith(`${root}/`)) await this.fetchNamed(root, name.slice(root.length + 1).trimEnd())
  }

  /** A name may have spaces, and words may follow it: the longest that is a file in the workspace is it. */
  private async fetchNamed(root: string, name: string): Promise<void> {
    for (let path = name, tries = 0; tries < 12 && /\/(attachments|pasted)\/./.test(path); tries++) {
      const to = inside(root, path)
      if (existsSync(to)) return
      try {
        await this.fetchFile(path, to)
        return
      } catch (error) {
        if (lineReason(error) !== 'refused') throw error
      }
      const shorter = path.replace(/[)\].,;:]+$|\s+\S*$/, '')
      if (shorter === path) break
      path = shorter
    }
    this.host.log?.warn('[threads] a file that a message names is not in the workspace')
  }

  private async fetchFile(path: string, to: string): Promise<void> {
    await mkdir(dirname(to), { recursive: true })
    const half = await open(`${to}.arriving`, 'w')
    try {
      for (let part = 0; ; part++) {
        const { data, more } = await this.line.home({ kind: 'attachment', path, part }, { wake: true, timeoutMs: LINE_MS }) as { data: string; more: boolean }
        await half.write(Buffer.from(data, 'base64'), 0, undefined, part * FILE_PART_BYTES)
        if (!more) break
      }
    } catch (error) {
      await rm(`${to}.arriving`, { force: true })
      throw error
    } finally {
      await half.close()
    }
    await rename(`${to}.arriving`, to)
  }

  /** What the workspace says of the thread and its project. */
  private async takeNow(now: WorkspaceNow): Promise<void> {
    const { workspaceRoot: root, slug, threadId, workspaceId, projectId } = this.state.now
    const runner = this.host.runner()
    if (now.project) {
      const before = this.project()?.config
      saveProjectConfig(root, now.project as unknown as LoadedProject['config'])
      await this.host.projectChanged()
      if (!before?.archivedAt && now.project.archivedAt) await runner.archive(workspaceId, projectId)
    }
    const before = this.thread()
    updateThreadsIndex(root, slug, (index) => {
      const thread = index.threads.find(th => th.id === threadId)
      if (!thread) return
      const target = thread as unknown as Record<string, unknown>
      for (const [key, value] of Object.entries(now.fields)) {
        if (key === 'pr' && !value) continue
        if (key === 'endedPrs') {
          // what follows from them is the workspace's; the branch is here
          const ends = endsOfBoth(value as ThreadRecord['endedPrs'] ?? undefined, thread.endedPrs)
          thread.endedPrs = ends?.map(({ resolves: _, ...one }) => one)
          continue
        }
        if (value === null) delete target[key]
        else target[key] = value
      }
    })
    if (now.spentElsewhereUsd !== undefined) keepOneProjectUsageRecord(getProjectPath(root, slug), { ts: Date.now(), sessionId: ELSEWHERE, costUsd: now.spentElsewhereUsd, inputTokens: 0, outputTokens: 0 })
    this.state.change({ heard: { now: now.digest, project: now.projectDigest } })
    const isPaused = !!readThreadsIndex(root, slug).paused
    if (now.paused && !isPaused) await runner.pause(workspaceId, projectId)
    else if (!now.paused && isPaused) await runner.resume(workspaceId, projectId)
    // Its title is the name of its chat
    const after = this.thread()
    if (after?.sessionId && after.title !== before?.title) await this.host.rename(after.sessionId, after.title).catch(() => undefined)
    // AUT-7: the note that wakes a thread which waits for the goal's money comes before the money
    const project = this.project()
    if (project && (after?.goal?.usd ?? 0) > (before?.goal?.usd ?? 0)) runner.goalMoneyCame(workspaceId, project, [threadId])
    // One that waited for a place, or was reopened before it began
    if (after && !after.sessionId) void runner.schedule(workspaceId, projectId)
  }

  /** `message_project` of the thread: its workspace knows the others. */
  async messageProject(input: unknown): Promise<{ message: string }> {
    const id = randomUUID()
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.line.home({ kind: 'message_project', id, input }, { wake: true, timeoutMs: LINE_MS }) as { message: string }
      } catch (error) {
        if (lineReason(error) === 'refused' || attempt >= 4 || this.isClosed) throw error
        await new Promise(resolve => { setTimeout(resolve, this.timing.againMs[Math.min(attempt, this.timing.againMs.length - 1)]) })
      }
    }
  }

  /** What the thread signs in with; `renew` one that ran out. */
  async signIns(renew?: SignIn['id']): Promise<SignIn[]> {
    return (await this.line.home({ kind: 'credentials', ...(renew ? { renew } : {}) }, { wake: true, timeoutMs: LINE_MS }) as { items: SignIn[] }).items
  }

  /** The machine stops: the last of the thread is told, as far as somebody hears it. */
  async close(withinMs = 5_000): Promise<void> {
    if (this.isClosed) return
    const last = (async () => {
      await this.inTurn(() => this.sendFiles(true)).catch(() => undefined)
      await this.flush(true)
    })()
    await Promise.race([last.catch(() => undefined), new Promise(resolve => { setTimeout(resolve, withinMs) })])
    this.isClosed = true
    for (const timer of [this.timer, this.filesTimer]) if (timer) clearTimeout(timer)
  }
}

const SEND_MESSAGE = RPC_CHANNELS.sessions.SEND_MESSAGE

/** What a page sent to a chat, under the name of the note, with its files as they are here now. */
async function namedSend(note: Extract<Note, { do: 'call' }>): Promise<unknown[]> {
  const [chat, text, files, stored, options] = note.args as [string, string, FileAttachment[] | null, unknown[] | null, SendMessageOptions | null]
  const attachments = files && await Promise.all(files.map(async (file) => {
    const here = file.storedPath && !file.base64 && !file.text ? await readStoredAttachment(file.storedPath) : null
    return here ? { ...here, ...file, base64: here.base64, text: here.text } : file
  }))
  return [chat, text, attachments ?? undefined, stored ?? undefined, { ...options, sentAs: note.id, optimisticMessageId: options?.optimisticMessageId ?? note.id } satisfies SendMessageOptions]
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))
