/**
 * This computer lets the person's own chats in the cloud use folders of it (CLI-7, docs/desktop/share-a-folder.md).
 *
 * The app calls out: it opens one WebSocket to the platform and waits there for calls (`@nexgile/platform-client/computer-line`). The platform looks at whose chat
 * it is. Here, whatever comes over the line, only what the person allowed is done: in the picked folders (`paths.ts`, `files.ts`), for the time they said, and each
 * command only after a yes at this computer (`commands.ts`), with the app's own rules and its sandbox around it.
 *
 * - **Stop** and the end of the time are felt here first: nothing is done after them, also not what was under way. Then the platform hears of it.
 * - A line that breaks comes back by itself. What was under way goes on for half a minute, and the same call that comes again gets its answer.
 * - What was shared stays shared when the app is started again, until its time is over.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import type { PlatformClient } from '@nexgile/platform-client'
import {
  COMPUTER_LINE, COMPUTER_LINE_CLOSED, COMPUTER_LINE_PATH, COMPUTER_LINE_VERSION, type ComputerCaller, type ComputerDo, type ComputerNoSaid, type ComputerSaid, type FromComputer, readLine, ToComputer,
} from '@nexgile/platform-client/computer-line'
import { PlatformApiError } from '@nexgile/platform-client/errors'
import { COMPUTER_LIMITS, type ComputerSystem } from '@nexgile/platform-client/schemas/computers'
import type {
  FolderCall, FolderOffer, FolderPlaces, FolderQuestion, FolderShareEnd, LocalFoldersState, ShareFoldersNo, ShareFoldersRequest, ShareFoldersResult,
} from '@nexgile/shared/local-folders'
import { z } from 'zod'
import { CloudNotSignedInError, isCloudUnreachable } from '../cloud/cloud-account'
import type { MovesAccount, MovesLog } from '../chat-moves/cloud-line'
import { CallList, type Noted, requestOf } from './calls'
import { LocalCommands, type LocalCommandsOptions } from './commands'
import { type BegunWrite, ComputerRefusal, LocalFiles, reasonOf, type SharedFolder, shownIn, whatBecame, withReal } from './files'
import { mayPick, plainly } from './paths'

/** What a rule of the app says to a command or a change. */
export type RuleSays = { effect: 'deny' | 'ask'; words: string; /** The place starts programs or says what agents may do. */ isProtected?: true } | null

export interface LocalFoldersOptions {
  /** Of this program alone. */
  dir: string
  account: MovesAccount
  /** Where the secret of the line is kept: the encrypted store of the app. */
  secret: { get(): Promise<string | null>; set(secret: string): Promise<void>; delete(): Promise<void> }
  /** Keys and settings that nobody reaches. */
  places(): readonly string[]
  /** The rules of the app for commands and files, and those of the organisation for this computer. */
  ruleOf(call: { kind: 'run'; command: string; folder: string } | { kind: 'write'; path: string }): RuleSays
  /** An administrator of this computer forbids it (`allowCloudFolders`). */
  isManagedOff(): boolean
  changed(state: LocalFoldersState): void
  clientName: string
  log: MovesLog
  home?: string
  commands?: (options: LocalCommandsOptions) => Pick<LocalCommands, 'isSandboxed' | 'run' | 'close'>
  fetch?: typeof fetch
  openSocket?: (address: string) => WebSocket
  now?: () => number
  timing?: Partial<Timing>
}

interface Timing { againMs: number; slowMs: number; silentMs: number; helloMs: number; graceMs: number; askMs: number; partMs: number; busyMs: number }
const TIMING: Timing = {
  againMs: 1_000, slowMs: 60_000, silentMs: COMPUTER_LINE.silentMs, helloMs: 15_000, graceMs: 30_000, askMs: COMPUTER_LIMITS.askSeconds * 1_000, partMs: 60_000, busyMs: COMPUTER_LINE.busyMs,
}
const TRIES_MS = [1, 2, 4, 8, 15, 30]
const QUESTIONS = 3
/** A timer of Node counts to 24 days. */
const LONGEST_TIMER = 2 ** 31 - 1

const Folder = z.object({ path: z.string(), real: z.string(), write: z.boolean() })
const Share = z.object({
  id: z.string(), address: z.string(), organisation: z.object({ id: z.string(), name: z.string() }), folders: z.array(Folder).min(1).max(COMPUTER_LIMITS.folders), mayRun: z.boolean(), asksBeforeWrite: z.boolean(),
  until: z.number(), sharedAt: z.number(),
})
type Share = z.infer<typeof Share>
const Kept = z.object({
  version: z.literal(1), deviceId: z.uuid(), share: Share.nullable(),
  /** Shares that ended here, of which the platform does not know yet. */
  untold: z.array(z.object({ id: z.string(), address: z.string(), orgId: z.string() })).max(50),
  ended: z.object({ why: z.enum(['time', 'elsewhere', 'not_allowed', 'signed_out', 'managed']), at: z.number() }).nullable(),
})
type Kept = z.infer<typeof Kept>

/** What is shared now, and everything that ends with it. */
interface Live {
  share: Share
  secret: string
  files: LocalFiles
  commands: Pick<LocalCommands, 'isSandboxed' | 'run' | 'close'>
  stop: AbortController
  isThere: boolean[]
  ends: ReturnType<typeof setTimeout> | null
}

interface Line { socket: WebSocket; isOpen: boolean; heardAt: number; watch: ReturnType<typeof setInterval> | null }

interface Running {
  id: string
  what: ComputerDo
  request: string
  stop: AbortController
  /** Where the answer goes: a newer line when the first one broke. */
  line: Line | null
  parts: Buffer[]
  got: number
  wake: () => void
  asks: boolean
  over: Promise<void>
}

class Stopped extends Error {}

const untoldOf = ({ id, address, organisation }: Share): Kept['untold'][number] => ({ id, address, orgId: organisation.id })

export const systemOf = (platform: NodeJS.Platform): ComputerSystem => (platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : 'linux')

export class LocalFolders {
  private readonly file: string
  private readonly calls: CallList
  private readonly timing: Timing
  private readonly home: string
  private kept: Kept = { version: 1, deviceId: randomUUID(), share: null, untold: [], ended: null }
  private live: Live | null = null
  private line: Line | null = null
  private again: ReturnType<typeof setTimeout> | null = null
  private tries = 0
  private isOutside = false
  private isAsleep = false
  private isClosed = false
  private readonly running = new Map<string, Running>()
  private readonly questions = new Map<string, { question: FolderQuestion; answer(says: 'yes' | 'no' | 'no_answer'): void }>()
  /** Commands that ended, with what they wrote, for the same call once more. */
  private readonly outputs = new Map<string, ComputerSaid>()
  private grace: ReturnType<typeof setTimeout> | null = null
  private starting: Promise<void> | null = null
  private changing: Promise<unknown> = Promise.resolve()

  constructor(private readonly o: LocalFoldersOptions) {
    this.file = join(o.dir, 'state.json')
    this.calls = new CallList(join(o.dir, 'calls.jsonl'), () => this.now())
    this.timing = { ...TIMING, ...o.timing }
    this.home = o.home ?? homedir()
  }

  private now(): number {
    return this.o.now?.() ?? Date.now()
  }

  // ---- what the windows see and do ----

  state(): LocalFoldersState {
    const { live } = this
    return {
      isOffered: true,
      share: live && {
        id: live.share.id, address: live.share.address, organisation: live.share.organisation, mayRun: live.share.mayRun, asksBeforeWrite: live.share.asksBeforeWrite, until: new Date(live.share.until).toISOString(),
        folders: live.share.folders.map(({ path, write }, at) => ({ path, write, isThere: live.isThere[at] ?? true })), line: this.line?.isOpen ? 'open' : this.isOutside ? 'outside' : 'waits', running: this.running.size,
      },
      ended: live ? null : this.kept.ended,
      questions: [...this.questions.values()].map(({ question }) => question),
      calls: this.calls.shown(),
    }
  }

  /** All that is kept of what chats did here; the state, which goes to each window with each call, holds the newest. */
  allCalls(): FolderCall[] {
    return this.calls.shown(Infinity)
  }

  private changed(): void {
    this.o.changed(this.state())
  }

  /** Reads what was shared before the app was closed, and goes on with it. */
  start(): Promise<void> {
    this.starting ??= this.load().catch((error: unknown) => this.o.log.warn(`[local-folders] ${error instanceof Error ? error.message : String(error)}`))
    return this.starting
  }

  private async load(): Promise<void> {
    await mkdir(this.o.dir, { recursive: true, mode: 0o700 })
    const read = Kept.safeParse(await readFile(this.file, 'utf8').then((text) => JSON.parse(text) as unknown, () => null))
    if (read.success) this.kept = read.data
    for (const call of await this.calls.load()) {
      const { begun, ...rest } = call
      // a file is changed in one step: its content says whether that happened
      const said = begun && (await whatBecame(begun))
      await this.calls.note({ ...rest, ...(said ? { said } : call.kind === 'run' ? { isUnknown: true } : { no: { why: 'stopped' as const } }) })
    }
    void this.tell()
    const { share } = this.kept
    if (!share) return this.changed()
    const secret = await this.o.secret.get().catch(() => null)
    if (this.o.isManagedOff()) return this.end('managed')
    if (share.until <= this.now()) return this.end('time')
    if (!secret || this.o.account.address() !== share.address) return this.end('signed_out')
    await this.begin(share, secret)
  }

  /** Where this computer can be given to, for the form. */
  async places(): Promise<FolderPlaces> {
    if (this.o.isManagedOff()) return { state: 'managed' }
    const address = this.o.account.address()
    if (!address) return { state: 'signed_out' }
    try {
      const organisations = await this.o.account.organisations(address)
      if (!organisations) return { state: 'signed_out' }
      const client = await this.client(address)
      const offers = await Promise.all(organisations.map(async ({ id, slug, name }): Promise<FolderOffer[]> => {
        try {
          const { reach, mayChangeRules } = await client.call('computers.list', { params: { orgId: id } })
          return [{ id, name, reach, rulesUrl: mayChangeRules ? `${address.replace(/\/+$/, '')}/o/${encodeURIComponent(slug)}/settings/own-computers` : null }]
        } catch (error) {
          // the operator did not switch it on there, or this organisation has nothing for a program: as if there were no such thing
          if (error instanceof PlatformApiError && error.status < 500 && error.status !== 401 && error.status !== 429) return []
          throw error
        }
      }))
      return { state: 'ready', computer: this.computerName(), organisations: offers.flat() }
    } catch (error) {
      return { state: error instanceof CloudNotSignedInError ? 'signed_out' : 'unreachable' }
    }
  }

  private computerName(): string {
    return plainly(hostname().replace(/\.local$/, '')).slice(0, COMPUTER_LIMITS.nameChars).trim() || 'Computer'
  }

  /** Comes with the shapes of all answers of the platform, which a start of the engine does not need. */
  private async client(address: string): Promise<PlatformClient> {
    const { createPlatformClient } = await import('@nexgile/platform-client')
    return createPlatformClient({
      baseUrl: address.replace(/\/+$/, ''), auth: { type: 'token', token: () => this.o.account.token(address) }, clientName: this.o.clientName, timeoutMs: 30_000, ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
    })
  }

  /** One folder, as the person picked it; or why it cannot be. */
  async look(path: string): Promise<{ real: string } | { why: ShareFoldersNo }> {
    const checks = { platform: process.platform, home: await realpath(this.home).catch(() => this.home), places: await withReal(this.o.places()) }
    const early = mayPick(path, checks)
    if (early) return { why: early }
    try {
      const real = await realpath(path)
      if (!(await stat(real)).isDirectory()) return { why: 'not_a_folder' }
      const why = mayPick(real, checks)
      return why ? { why } : { real }
    } catch {
      return { why: 'not_there' }
    }
  }

  share(request: ShareFoldersRequest): Promise<ShareFoldersResult> {
    return this.inTurn(async () => {
      await this.start()
      if (this.o.isManagedOff()) return { ok: false, why: 'managed' }
      const address = this.o.account.address()
      if (!address) return { ok: false, why: 'signed_out' }
      if (request.folders.length === 0 || request.folders.length > COMPUTER_LIMITS.folders) return { ok: false, why: 'too_many' }
      const folders: SharedFolder[] = []
      for (const { path, write } of request.folders) {
        const looked = await this.look(path)
        if ('why' in looked) return { ok: false, why: looked.why, path }
        if (!folders.some((one) => one.real === looked.real)) folders.push({ path, real: looked.real, write })
      }
      const before = this.live?.share
      let made: { id: string; secret: string }
      try {
        const answer = await (await this.client(address)).call('computers.share', {
          params: { orgId: request.organisation.id },
          body: { deviceId: this.kept.deviceId, name: this.computerName(), system: systemOf(process.platform), mayWrite: folders.some((one) => one.write), mayRun: request.mayRun, hours: request.hours },
        })
        made = { id: answer.computer.id, secret: answer.secret }
      } catch (error) {
        return { ok: false, why: whyNot(error) }
      }
      // what the share of before still did ends with it
      this.cease()
      const isElsewhere = before && before.id !== made.id
      const at = this.now()
      const share: Share = { id: made.id, address, organisation: request.organisation, folders, mayRun: request.mayRun, asksBeforeWrite: request.asksBeforeWrite, sharedAt: at, until: at + request.hours * 3_600_000 }
      try {
        await this.o.secret.set(made.secret)
        await this.keep({ ...this.kept, share, ended: null, untold: isElsewhere ? [...this.kept.untold, untoldOf(before)] : this.kept.untold })
      } catch (error) {
        // What this computer cannot remember it could not stop after a restart either: nothing is shared
        this.o.log.warn(`[local-folders] The share could not be kept: ${error instanceof Error ? error.message : String(error)}`)
        await this.forget(null, share)
        void this.tell()
        this.changed()
        return { ok: false, why: 'failed' }
      }
      void this.tell()
      await this.begin(share, made.secret)
      return { ok: true }
    })
  }

  /** At once. The platform hears of it afterwards; whether it does changes nothing here. */
  stop(): Promise<void> {
    const share = this.live?.share ?? this.kept.share
    this.cease()
    this.changed()
    return this.inTurn(async () => {
      if (!share || this.kept.share?.id !== share.id) return
      await this.forget(null, share)
      void this.tell()
    })
  }

  answer(id: string, says: 'yes' | 'no'): void {
    this.questions.get(id)?.answer(says)
  }

  /** Signed out, or in elsewhere: what was shared was shared with that sign-in. */
  accountChanged(): void {
    const { live } = this
    if (live && this.o.account.address() !== live.share.address) void this.end('signed_out')
  }

  /** The rules of whoever manages this computer changed. */
  rulesChanged(): void {
    if (this.live && this.o.isManagedOff()) void this.end('managed')
  }

  /** The computer goes to sleep: a chat is told at once instead of waiting for nobody. */
  sleeps(): void {
    this.isAsleep = true
    this.hangUp()
    this.stopRunning(new Stopped())
    this.changed()
  }

  wakes(): void {
    this.isAsleep = false
    if (!this.live) return
    if (this.live.share.until <= this.now()) return void this.end('time')
    this.tries = 0
    this.connect()
  }

  /** The app ends. What was shared goes on when it starts again, and a share that somebody stopped in the last moment does not: that is on the disk before this is over. */
  async close(): Promise<void> {
    this.isClosed = true
    const { live } = this
    this.cease()
    await this.changing
    await live?.commands.close().catch(() => {})
    await this.calls.close()
  }

  // ---- a share ----

  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    const mine = this.changing.then(run)
    this.changing = mine.catch(() => {})
    return mine
  }

  private async keep(kept: Kept): Promise<void> {
    this.kept = kept
    const next = `${this.file}.new`
    await writeFile(next, JSON.stringify(kept), { mode: 0o600 })
    await rename(next, this.file)
  }

  /** For what nobody waits for: what cannot be written is known until the app is closed, and is said in the log. */
  private async keepIfItCan(kept: Kept): Promise<void> {
    await this.keep(kept).catch((error: unknown) => this.o.log.warn(`[local-folders] What is shared could not be kept: ${error instanceof Error ? error.message : String(error)}`))
  }

  private async begin(share: Share, secret: string): Promise<void> {
    const make = this.o.commands ?? ((options) => new LocalCommands(options))
    const files = new LocalFiles({ folders: share.folders, home: this.home, places: [...this.o.places(), this.o.dir] })
    this.live = {
      share, secret, files, commands: make({ folders: share.folders, home: this.home, log: (message) => this.o.log.info(message) }), stop: new AbortController(), isThere: await files.there(), ends: null,
    }
    this.watchTime(this.live)
    this.tries = 0
    this.changed()
    this.connect()
  }

  private watchTime(live: Live): void {
    const left = live.share.until - this.now()
    if (left <= 0) return void this.end('time')
    live.ends = setTimeout(() => { if (this.live === live) this.watchTime(live) }, Math.min(left, LONGEST_TIMER))
    live.ends.unref?.()
  }

  /** From here on nothing is done for the share any more. No waiting before it. */
  private cease(): void {
    const { live } = this
    this.live = null
    this.hangUp()
    if (!live) return
    if (live.ends) clearTimeout(live.ends)
    live.stop.abort(new Stopped())
    this.stopRunning(new Stopped())
    if (!this.isClosed) void live.commands.close().catch(() => {})
  }

  private stopRunning(reason: Error): void {
    for (const one of this.running.values()) one.stop.abort(reason)
    for (const { answer } of [...this.questions.values()]) answer('no_answer')
  }

  private end(why: FolderShareEnd): Promise<void> {
    const share = this.live?.share ?? this.kept.share
    this.cease()
    this.changed()
    return this.inTurn(async () => {
      if (!share || this.kept.share?.id !== share.id) return
      await this.forget({ why, at: this.now() }, why === 'elsewhere' || why === 'not_allowed' ? null : share)
      void this.tell()
    })
  }

  /** A share that ended stays ended, also on a full disk: without its secret the next start does not go on with it. */
  private async forget(ended: Kept['ended'], untold: Share | null): Promise<void> {
    await this.keepIfItCan({ ...this.kept, share: null, ended, untold: [...this.kept.untold, ...(untold ? [untoldOf(untold)] : [])].slice(-50) })
    await this.o.secret.delete().catch((error: unknown) => this.o.log.warn(`[local-folders] The secret of a share that ended could not be deleted: ${error instanceof Error ? error.message : String(error)}`))
    this.changed()
  }

  /** The platform ends its part too. When it cannot be reached it is told at the next start, or ends by its own clock; without the line nothing comes through anyway. */
  private async tell(): Promise<void> {
    for (const one of this.kept.untold) {
      try {
        if (this.o.account.address() !== one.address) continue
        await (await this.client(one.address)).call('computers.stop', { params: { orgId: one.orgId, computerId: one.id } })
      } catch (error) {
        this.o.log.info(`[local-folders] The platform was not told of the end: ${error instanceof PlatformApiError ? error.code : error instanceof Error ? error.name : 'error'}`)
        // what is refused now is refused later too
        if (!(error instanceof PlatformApiError) || error.status >= 500 || error.status === 429 || error.status === 401) continue
      }
      // nothing is written any more: the next start tells it once more
      if (this.isClosed) return
      await this.inTurn(() => this.keepIfItCan({ ...this.kept, untold: this.kept.untold.filter(({ id }) => id !== one.id) }))
    }
  }

  // ---- the line ----

  private connect(): void {
    if (this.again) clearTimeout(this.again)
    this.again = null
    const { live } = this
    if (!live || this.line || this.isAsleep || this.isClosed) return
    let socket: WebSocket
    try {
      const address = `${live.share.address.replace(/\/+$/, '').replace(/^http/, 'ws')}${COMPUTER_LINE_PATH}`
      socket = this.o.openSocket?.(address) ?? new WebSocket(address)
    } catch (error) {
      this.o.log.warn(`[local-folders] ${error instanceof Error ? error.message : String(error)}`)
      return this.later()
    }
    const line: Line = { socket, isOpen: false, heardAt: performance.now(), watch: null }
    this.line = line
    line.watch = setInterval(() => {
      if (performance.now() - line.heardAt > (line.isOpen ? this.timing.silentMs : this.timing.helloMs)) this.broke(line, 0)
    }, Math.min(1_000, this.timing.silentMs / 4))
    line.watch.unref?.()
    socket.addEventListener('open', () => this.say(line, { t: 'hello', version: COMPUTER_LINE_VERSION, computerId: live.share.id, secret: live.secret }))
    socket.addEventListener('message', ({ data }) => { if (this.line === line) this.hear(live, line, data as unknown) })
    socket.addEventListener('close', ({ code }) => this.broke(line, code))
    socket.addEventListener('error', () => this.broke(line, 0))
  }

  private hangUp(): void {
    if (this.again) clearTimeout(this.again)
    this.again = null
    const { line } = this
    this.line = null
    if (!line) return
    if (line.watch) clearInterval(line.watch)
    try {
      line.socket.close(1000)
    } catch {
      // it was not open yet
    }
  }

  private broke(line: Line, code: number): void {
    if (this.line !== line) return
    const wasOpen = line.isOpen
    this.hangUp()
    if (code === COMPUTER_LINE_CLOSED.over) return void this.end((this.live?.share.until ?? 0) <= this.now() ? 'time' : 'elsewhere')
    if (code === COMPUTER_LINE_CLOSED.not_allowed) return void this.end('not_allowed')
    for (const one of this.running.values()) if (one.line === line) one.line = null
    // what nobody asks for again in half a minute ends
    this.grace ??= setTimeout(() => {
      this.grace = null
      for (const one of this.running.values()) if (!one.line) one.stop.abort(new Stopped())
    }, this.timing.graceMs)
    this.grace.unref?.()
    if (wasOpen) this.tries = 0
    this.isOutside = code === COMPUTER_LINE_CLOSED.outside || (this.isOutside && !wasOpen)
    this.later(code === COMPUTER_LINE_CLOSED.protocol || code === COMPUTER_LINE_CLOSED.newer || code === COMPUTER_LINE_CLOSED.outside)
    this.changed()
  }

  private later(isSlow = false): void {
    if (!this.live || this.isAsleep || this.isClosed || this.again) return
    const pause = isSlow ? this.timing.slowMs : TRIES_MS[Math.min(this.tries++, TRIES_MS.length - 1)]! * this.timing.againMs
    this.again = setTimeout(() => this.connect(), pause * (0.75 + Math.random() / 2))
    this.again.unref?.()
  }

  private say(line: Line | null, message: FromComputer): void {
    if (line?.socket.readyState === WebSocket.OPEN) line.socket.send(JSON.stringify(message))
  }

  private hear(live: Live, line: Line, data: unknown): void {
    line.heardAt = performance.now()
    const message = typeof data === 'string' ? readLine(ToComputer, data) : null
    // something that a newer platform says and this app does not know yet
    if (!message) return
    switch (message.t) {
      case 'welcome':
        line.isOpen = true
        this.isOutside = false
        this.tries = 0
        return this.changed()
      case 'ping':
        return this.say(line, { t: 'pong' })
      case 'cancel':
        return this.running.get(message.id)?.stop.abort(new Stopped())
      case 'part': {
        const one = this.running.get(message.id)
        if (!one || one.line !== line) return
        const bytes = Buffer.from(message.data, 'base64')
        one.got += bytes.length
        if (one.what.do === 'write' && one.got <= one.what.bytes) one.parts.push(bytes)
        return one.wake()
      }
      case 'call':
        return void this.called(live, line, message.id, message.what, message.from)
    }
  }

  // ---- a call ----

  private async called(live: Live, line: Line, id: string, what: ComputerDo, from: ComputerCaller): Promise<void> {
    const request = requestOf(what)
    const before = this.running.get(id)
    if (before) {
      // the same call over a newer line: it hears what comes of the first one
      if (before.request !== request) return this.say(line, { t: 'no', id, no: { why: 'failed' } })
      before.line = line
      return this.say(line, { t: 'busy', id, asks: before.asks })
    }
    const known = this.calls.get(id)
    if (known) {
      const answer = known.of === request ? this.sameAgain(known) : { no: { why: 'failed' as const } }
      if (answer) return 'said' in answer ? this.say(line, { t: 'said', id, said: answer.said }) : this.say(line, { t: 'no', id, no: answer.no })
    }
    if (this.running.size >= COMPUTER_LINE.calls) return this.say(line, { t: 'no', id, no: { why: 'too_many' } })
    let ended = () => {}
    const one: Running = { id, what, request, stop: new AbortController(), line, parts: [], got: 0, wake: () => {}, asks: false, over: new Promise((resolve) => { ended = resolve }) }
    this.running.set(id, one)
    const busy = setInterval(() => this.say(one.line, { t: 'busy', id, asks: one.asks }), this.timing.busyMs)
    this.say(line, { t: 'busy', id, asks: false })
    let noted: Noted = { id, at: this.now(), kind: what.do, about: aboutOf(what, live.share.folders), chat: plainly(from.chat), workspace: plainly(from.workspace), of: request }
    const note = async (more: Partial<Noted>) => {
      noted = { ...noted, ...more }
      await this.calls.note(noted)
      this.changed()
    }
    const signal = AbortSignal.any([live.stop.signal, one.stop.signal])
    try {
      if (what.do !== 'folders') await note({})
      const { said, content } = await this.perform(live, one, what, from, signal, (begun) => note({ begun }))
      if (said.did === 'run') {
        this.outputs.set(id, said)
        if (this.outputs.size > 20) this.outputs.delete(this.outputs.keys().next().value!)
      }
      // done is done, also when nobody can be told any more
      if (what.do !== 'folders') await note({ said, begun: undefined }).catch(() => {})
      for (let at = 0; content && at < content.length; at += COMPUTER_LINE.partBytes) {
        signal.throwIfAborted()
        this.say(one.line, { t: 'part', id, data: content.subarray(at, at + COMPUTER_LINE.partBytes).toString('base64') })
        await this.drained(one.line, signal)
      }
      this.say(one.line, { t: 'said', id, said })
    } catch (error) {
      const refusal = error instanceof Stopped || signal.aborted ? new ComputerRefusal('stopped') : reasonOf(error)
      if (!(error instanceof ComputerRefusal) && refusal.why === 'failed') this.o.log.warn(`[local-folders] ${what.do}: ${error instanceof Error ? `${(error as NodeJS.ErrnoException).code ?? error.name}` : 'error'}`)
      const said: ComputerNoSaid = { why: refusal.why, ...(refusal.words ? { words: refusal.words.slice(0, 1_000) } : {}) }
      if (what.do !== 'folders' && !noted.said) await note({ no: said, begun: undefined }).catch(() => {})
      this.say(one.line, { t: 'no', id, no: said })
    } finally {
      clearInterval(busy)
      this.running.delete(id)
      ended()
      this.changed()
    }
  }

  /** A call that was here before. Null: it changed nothing, so it is done as if it came the first time. */
  private sameAgain(known: Noted): { said: ComputerSaid } | { no: ComputerNoSaid } | null {
    if (known.kind !== 'write' && known.kind !== 'run') return null
    if (known.said) return { said: this.outputs.get(known.id) ?? (known.said.did === 'run' ? { ...known.said, output: '(What it wrote is not kept.)', isCut: true } : known.said) }
    if (known.no && (known.no.why === 'refused' || known.no.why === 'no_answer')) return { no: known.no }
    if (known.kind === 'write') return null
    // a command that was stopped while it ran may have done half of its work
    return { no: known.no && known.no.why !== 'stopped' ? known.no : { why: 'unknown' } }
  }

  private async drained(line: Line | null, signal: AbortSignal): Promise<void> {
    while (line && line.socket.readyState === WebSocket.OPEN && line.socket.bufferedAmount > 4 * 1024 * 1024) {
      signal.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  private async perform(live: Live, one: Running, what: ComputerDo, from: ComputerCaller, signal: AbortSignal, noted: (begun: BegunWrite) => Promise<void>): Promise<{ said: ComputerSaid; content?: Buffer }> {
    const { files, share, commands } = live
    switch (what.do) {
      case 'folders': {
        live.isThere = await files.there()
        return { said: { did: 'folders', folders: share.folders.map(({ path, write }, at) => ({ path, write, ...(live.isThere[at] ? {} : { isGone: true }) })), mayRun: share.mayRun, system: systemOf(process.platform), until: new Date(share.until).toISOString() } }
      }
      case 'list': return { said: await files.list(what, signal) }
      case 'search': return { said: await files.search(what, signal) }
      case 'read': return files.read(what, signal)
      case 'write': {
        const content = await this.contentOf(one, what, signal)
        const found = await files.find(what.path)
        const before = await files.lookBeforeWrite(found, what.expects)
        const rule = this.o.ruleOf({ kind: 'write', path: found.real })
        if (rule?.effect === 'deny') throw new ComputerRefusal('rule', rule.words)
        if (share.asksBeforeWrite || rule) await this.ask(one, { kind: 'write', about: found.path, folder: found.folder.path, isSandboxed: true, isNew: before === null, bytes: what.bytes, ...(rule?.isProtected && { isProtected: true }) }, from, signal)
        return { said: await files.write(what, content, signal, noted, found.real) }
      }
      case 'run': {
        if (!share.mayRun) throw new ComputerRefusal('no_commands', 'The person did not allow commands on this computer.')
        const folder = await files.folderFor(what.folder)
        const rule = this.o.ruleOf({ kind: 'run', command: what.command, folder: folder.real })
        if (rule?.effect === 'deny') throw new ComputerRefusal('rule', rule.words)
        const isSandboxed = await commands.isSandboxed()
        await this.ask(one, { kind: 'run', about: what.command, folder: folder.path, isSandboxed, isNew: false }, from, signal)
        return { said: await commands.run(what.command, folder, what.seconds, signal) }
      }
    }
  }

  private async contentOf(one: Running, what: Extract<ComputerDo, { do: 'write' }>, signal: AbortSignal): Promise<Buffer> {
    while (one.got < what.bytes) {
      signal.throwIfAborted()
      let timer: ReturnType<typeof setTimeout> | undefined
      const stop = () => one.wake()
      signal.addEventListener('abort', stop, { once: true })
      const came = await new Promise<boolean>((resolve) => {
        one.wake = () => resolve(true)
        timer = setTimeout(resolve, this.timing.partMs, false)
      })
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      if (!came) throw new ComputerRefusal('failed', 'The content did not arrive.')
    }
    signal.throwIfAborted()
    const content = Buffer.concat(one.parts)
    one.parts = []
    if (content.length !== what.bytes || createHash('sha256').update(content).digest('hex') !== what.sha256) throw new ComputerRefusal('failed', 'The content arrived damaged.')
    return content
  }

  /** Only a person at this computer answers this. Whoever asks from the cloud cannot. */
  private async ask(one: Running, about: Pick<FolderQuestion, 'kind' | 'about' | 'folder' | 'isSandboxed' | 'isNew' | 'bytes' | 'isProtected'>, from: ComputerCaller, signal: AbortSignal): Promise<void> {
    if (this.questions.size >= QUESTIONS) throw new ComputerRefusal('too_many', 'Other questions wait for the person at the computer.')
    signal.throwIfAborted()
    one.asks = true
    this.say(one.line, { t: 'busy', id: one.id, asks: true })
    const question: FolderQuestion = { ...about, about: plainly(about.about), id: one.id, chat: plainly(from.chat), workspace: plainly(from.workspace), until: this.now() + this.timing.askMs }
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop = () => {}
    try {
      const says = await new Promise<'yes' | 'no' | 'no_answer'>((resolve) => {
        stop = () => resolve('no_answer')
        timer = setTimeout(resolve, this.timing.askMs, 'no_answer')
        signal.addEventListener('abort', stop, { once: true })
        this.questions.set(one.id, { question, answer: resolve })
        this.changed()
      })
      signal.throwIfAborted()
      if (says === 'no') throw new ComputerRefusal('refused')
      if (says === 'no_answer') throw new ComputerRefusal('no_answer')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      this.questions.delete(one.id)
      one.asks = false
      this.say(one.line, { t: 'busy', id: one.id, asks: false })
      this.changed()
    }
  }
}

function aboutOf(what: ComputerDo, folders: readonly SharedFolder[]): string {
  switch (what.do) {
    case 'folders': return ''
    case 'run': return plainly(what.command)
    case 'search': return plainly(what.words)
    default: return plainly(shownIn(folders, what.path))
  }
}

function whyNot(error: unknown): ShareFoldersNo {
  if (error instanceof CloudNotSignedInError) return 'signed_out'
  if (error instanceof PlatformApiError) {
    const reason = (error.details as { reason?: unknown } | null | undefined)?.reason
    if (error.status === 401) return 'signed_out'
    if (reason === 'rules') return 'rules'
    if (reason === 'computers') return 'computers'
    if (error.code === 'feature_disabled' || error.status === 404) return 'switched_off'
    return error.status >= 500 || error.status === 429 ? 'unreachable' : 'failed'
  }
  return isCloudUnreachable(error) ? 'unreachable' : 'failed'
}
