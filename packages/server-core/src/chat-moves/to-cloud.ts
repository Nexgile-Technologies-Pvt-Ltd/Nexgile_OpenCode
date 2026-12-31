/**
 * The desktop app's side of a chat that goes on in the cloud (CLI-5, docs/cloud/move-a-chat.md): it asks where the chat can go,
 * makes the file, sends it in parts, and waits until the workspace has the chat.
 *
 * What it does is written into the app's folder before it is done, so that a move goes on after the app was closed, the
 * computer slept or the train was in a tunnel: under the same number, with only the parts that are missing. One chat moves once
 * at a time. The file lies there only as long as the move needs it, and only its owner can read it.
 */
import type { ChatMoveMark } from '@nexgile/core/types'
import { CHAT_MOVE_LIMITS, CHAT_MOVE_PART_TYPE, chatMoveParts, PlatformApiError, type ChatMove } from '@nexgile/platform-client'
import type { ChatMovePack, MoveLook } from '@nexgile/shared/chat-moves/types'
import type { MoveOrganisation, MoveOverview, MoveProblem, MoveRequest, MoveStep, MoveTargets, MoveUnderWay } from '@nexgile/shared/chat-moves/to-cloud'
import { createHash, randomUUID } from 'node:crypto'
import { open, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { CloudNotSignedInError } from '../cloud/cloud-account'
import type { ChatToMove } from '../sessions/session-manager/moves'
import { chatAddress, CloudLine, eachPart, FAILURES, isAgainLater, KeptMoves, kindOf, MoveStopped, partLength, PAUSES_MS, stoppedBy, systemHere, type MovesAccount, type MovesLog } from './cloud-line'
import { remotesOf } from './git-look'
import { lookAtMove, packMove, type AskedFolder } from './send'

export interface ToCloudChats {
  chatToMove(sessionId: string, workspaceId: string): Promise<ChatToMove | null>
  /** The folders in which a chat works; null when there is no such chat. */
  foldersOfChat(sessionId: string, workspaceId: string): string[] | null
  markChatMoved(sessionId: string, moveId: string, mark: ChatMoveMark | null): void
}

export interface ToCloudOptions {
  folder: string
  account: MovesAccount
  chats: ToCloudChats
  /** Something changed that a window shows. */
  changed(overview: MoveOverview): void
  log: MovesLog
  fetch?: typeof fetch
  now?: () => number
  home?: string
  /** Of the pauses, for tests. */
  timeScale?: number
}

/** What is written down of a move. `make`: the file is not whole; `send`: it is, and goes; `wait`: all of it was sent. */
interface Kept {
  version: 1
  /** The window's number of it, and the name of its files. */
  id: string
  /** Its number in the cloud. A new one, when what was sent is gone and the move begins again. */
  cloudId: string
  request: MoveRequest
  address: string
  phase: 'make' | 'send' | 'wait'
  step: MoveStep
  bytes: number
  sentBytes: number
  problem: MoveProblem | null
  canGoOn: boolean
  url: string | null
  lastMessageId: string | null
  /** The person stopped it, and the cloud does not know yet. */
  isToDrop?: true
}

interface Running { stop: AbortController; done: Promise<void> }

/** A new workspace gets its machine and its repositories first: every 3 seconds, for 15 minutes. */
const WAKING_TURNS = 300
/** The platform tries for about 40 minutes to get the chat into the workspace: every 5 seconds. */
const TAKING_TURNS = 540
const OFFER_KEPT_MS = 10 * 60_000

/** What was sent is not there any more, or came there damaged: the move begins again under a new number. */
class BeginAgain extends Error {
  constructor(readonly problem: MoveProblem = 'too_late') {
    super(problem)
  }
}

export class ChatsToCloud {
  private readonly moves = new Map<string, Kept>()
  private readonly running = new Map<string, Running>()
  private readonly line: CloudLine
  private readonly files: KeptMoves<Kept>
  /** Those that nobody answers at this moment. */
  private readonly cutOff = new Set<string>()
  private offer: { address: string | null; at: number; isOffered: boolean } | null = null
  private asking: Promise<void> | null = null
  private loaded: Promise<void> | null = null

  constructor(private readonly o: ToCloudOptions) {
    this.files = new KeptMoves(o.folder, o.log)
    this.line = new CloudLine({ account: o.account, clientName: 'desktop-chat-moves', cutOff: (id, isCutOff) => this.sayCutOff(id, isCutOff), fetch: o.fetch, timeScale: o.timeScale })
  }

  /** Goes on with what the app was doing when it was closed. */
  start(): Promise<void> {
    this.loaded ??= this.load()
    return this.loaded
  }

  async overview(): Promise<MoveOverview> {
    await this.start()
    void this.askOffer()
    return this.say()
  }

  /** Signed in, signed out, or to another address. */
  accountChanged(): void {
    this.offer = null
    void this.askOffer()
  }

  async look(workspaceId: string, sessionId: string): Promise<MoveLook | { problem: MoveProblem }> {
    try {
      return await lookAtMove(await this.chat(workspaceId, sessionId), this.home)
    } catch (error) {
      return { problem: stoppedBy(error).problem }
    }
  }

  /** Where this chat can go. */
  async targets(workspaceId: string, sessionId: string): Promise<MoveTargets> {
    const folders = this.o.chats.foldersOfChat(sessionId, workspaceId) ?? []
    const remotes = (await Promise.all(folders.map(folder => remotesOf(folder).catch(() => [])))).flat().map(remote => remote.url)
    return this.askTargets([...new Set(remotes)].slice(0, CHAT_MOVE_LIMITS.remotes))
  }

  /** Sends the chat. One that is on its way already stays the one that it is. */
  async send(request: MoveRequest): Promise<MoveUnderWay> {
    await this.start()
    const before = [...this.moves.values()].find(move => move.request.sessionId === request.sessionId && move.step !== 'done' && move.step !== 'stopped')
    if (before && before.step !== 'failed') return this.sayOf(before)
    if (before) {
      // It stopped without an answer, and the chat may have arrived all the same: never two of it
      const there = await this.stop(before.id)
      if (there) return there
    }
    for (const move of this.moves.values()) if (move.step === 'done' && move.request.sessionId === request.sessionId) this.moves.delete(move.id)
    const address = this.o.account.address()
    if (!address) throw new Error('Sign in to Nexgile Cloud first.')
    const move: Kept = {
      version: 1, id: randomUUID(), cloudId: randomUUID(), request, address, phase: 'make', step: 'waking', bytes: 0, sentBytes: 0, problem: null, canGoOn: false, url: null, lastMessageId: null,
    }
    await this.keep(move)
    this.run(move)
    return this.sayOf(move)
  }

  /** Tries again where it stopped. */
  async goOn(id: string): Promise<MoveUnderWay | null> {
    await this.start()
    const move = this.moves.get(id)
    if (!move) return null
    // A window hears of the failure while that is still written down
    if (move.step === 'failed') await this.running.get(id)?.done
    if (move.step === 'failed' && move.canGoOn) {
      Object.assign(move, { problem: null, canGoOn: false, step: move.phase === 'make' ? 'packing' : move.phase === 'send' ? 'sending' : 'taking' } satisfies Partial<Kept>)
      await this.keep(move)
      this.run(move)
    }
    return this.sayOf(move)
  }

  /** Stops it, without a rest there. Null: it is gone. Otherwise the workspace has or makes the chat already. */
  async stop(id: string): Promise<MoveUnderWay | null> {
    await this.start()
    const move = this.moves.get(id)
    if (!move || move.step === 'done') return move ? this.sayOf(move) : null
    const running = this.running.get(id)
    running?.stop.abort()
    await running?.done
    // It was there in the same moment
    if ((move.step as MoveStep) === 'done') return this.sayOf(move)
    if (move.phase !== 'make') {
      const isGone = await this.drop(move)
      if (!isGone) {
        Object.assign(move, { phase: 'wait', step: 'taking', problem: null, canGoOn: false } satisfies Partial<Kept>)
        await this.keep(move)
        this.run(move)
        return this.sayOf(move)
      }
    }
    move.step = 'stopped'
    this.o.log.info(`[chat-move] ${id} was stopped`)
    if (!move.isToDrop) await this.forget(move)
    this.o.changed(this.say())
    return null
  }

  /** For tests and the end of the app: nothing is stopped in the cloud. */
  async close(): Promise<void> {
    for (const running of this.running.values()) running.stop.abort()
    await Promise.all([...this.running.values()].map(running => running.done))
  }

  // ── what is written down ──────────────────────────────────────────────────

  private say(): MoveOverview {
    return { isOffered: this.offer?.address === this.o.account.address() && this.offer?.isOffered === true, moves: [...this.moves.values()].filter(move => move.step !== 'stopped').map(move => this.sayOf(move)) }
  }

  private sayOf(move: Kept): MoveUnderWay {
    return {
      id: move.id, workspaceId: move.request.workspaceId, sessionId: move.request.sessionId, target: move.request.target, step: move.step,
      sentBytes: move.sentBytes, bytes: move.bytes, isCutOff: this.cutOff.has(move.id), problem: move.problem, canGoOn: move.canGoOn, url: move.url,
    }
  }

  private async load(): Promise<void> {
    for (const move of await this.files.load()) this.moves.set(move.id, move)
    for (const move of this.moves.values()) {
      if (move.isToDrop) void this.dropLater(move)
      else if (move.step !== 'failed') this.run(move)
    }
  }

  private async keep(move: Kept): Promise<void> {
    this.moves.set(move.id, move)
    await this.files.write(move)
    this.o.changed(this.say())
  }

  private async forget(move: Kept): Promise<void> {
    this.moves.delete(move.id)
    await this.files.remove(move)
  }

  // ── the way ───────────────────────────────────────────────────────────────

  private run(move: Kept): void {
    if (this.running.has(move.id)) return
    const stop = new AbortController()
    const done = this.work(move, stop.signal).catch(error => {
      if (stop.signal.aborted) return
      const { problem, canGoOn } = stoppedBy(error)
      this.o.log.warn(`[chat-move] ${move.id} stopped while it was ${move.step}: ${problem} (${kindOf(error)})`)
      return this.keep(Object.assign(move, { step: 'failed', problem, canGoOn } satisfies Partial<Kept>))
    }).catch(error => this.o.log.warn(`[chat-move] ${move.id}: ${error instanceof Error ? error.name : 'error'}`)).finally(() => this.running.delete(move.id))
    this.running.set(move.id, { stop, done })
  }

  private async work(move: Kept, signal: AbortSignal): Promise<void> {
    for (let again = 0; ; again++) {
      try {
        if (move.phase === 'make') await this.make(move, signal)
        if (move.phase === 'send') await this.sendParts(move, signal)
        await this.waitForChat(move, signal)
        return
      } catch (error) {
        const begin = error instanceof BeginAgain ? error : move.phase !== 'make' && isGone(error) ? new BeginAgain() : null
        if (!begin) throw error
        if (again > 0) throw new MoveStopped(begin.problem, true)
        // One that is only late would become a second chat beside the new one
        if (!(await this.isThrownAway(move, signal))) {
          await this.keep(Object.assign(move, { phase: 'wait', step: 'taking' } satisfies Partial<Kept>))
          continue
        }
        // The same chat, as it is now
        await this.keep(Object.assign(move, { cloudId: randomUUID(), phase: 'make', step: 'packing', bytes: 0, sentBytes: 0 } satisfies Partial<Kept>))
      }
    }
  }

  /** Whether nothing comes of what was sent under this number any more. False: the workspace has the chat, or makes it already. */
  private async isThrownAway(move: Kept, signal: AbortSignal): Promise<boolean> {
    const { orgId, workspaceId } = move.request.target
    try {
      await this.line.call(move, signal, client => client.call('chatMoves.drop', { params: { orgId, workspaceId, moveId: move.cloudId } }, { signal, retry: false }))
      return true
    } catch (error) {
      if (error instanceof PlatformApiError && error.status === 409) return false
      if (isGone(error)) return true
      throw error
    }
  }

  private async make(move: Kept, signal: AbortSignal): Promise<void> {
    const { request } = move
    const path = this.files.pathOf(move.id, 'move')
    await rm(path, { force: true })
    const { bytes, pack } = await packMove(await this.chat(request.workspaceId, request.sessionId), {
      id: move.cloudId, path, from: { side: 'computer', system: systemHere(), home: this.home }, answers: request.answers, home: this.home, signal, limit: CHAT_MOVE_LIMITS.bytes,
      ask: async folders => {
        const has = await this.ask(move, folders, signal)
        await this.step(move, 'packing')
        return has
      },
    })
    signal.throwIfAborted()
    await this.keep(Object.assign(move, { phase: 'send', step: 'sending', bytes, lastMessageId: lastMessageOf(pack) } satisfies Partial<Kept>))
  }

  private async step(move: Kept, step: MoveStep): Promise<void> {
    if (move.step === step) return
    move.step = step
    await this.keep(move)
  }

  private async ask(move: Kept, folders: AskedFolder[], signal: AbortSignal): Promise<string[][]> {
    const { orgId, workspaceId } = move.request.target
    for (let turn = 0; turn < WAKING_TURNS; turn++) {
      const answer = await this.line.call(move, signal, client => client.call('chatMoves.ask', { params: { orgId, workspaceId }, body: { folders } }, { signal, retry: false }))
      if (answer.state === 'ready') return answer.has
      await this.step(move, 'waking')
      await this.line.pause(3_000, signal)
    }
    throw new MoveStopped('workspace_failed', true)
  }

  private async sendParts(move: Kept, signal: AbortSignal): Promise<void> {
    const { orgId, workspaceId } = move.request.target
    const params = { orgId, workspaceId, moveId: move.cloudId }
    const begun = await this.line.call(move, signal, client => client.call('chatMoves.begin', { params: { orgId, workspaceId }, body: { id: move.cloudId, sizeBytes: move.bytes } }, { signal, retry: false }))
    if (this.isOver(begun.move)) return
    const parts = chatMoveParts(move.bytes)
    const sizeOf = (part: number) => partLength(move.bytes, part, parts)
    move.sentBytes = begun.move.arrived.reduce((sum, part) => sum + sizeOf(part), 0)
    await this.keep(move)
    const missing = Array.from({ length: parts }, (_, i) => i + 1).filter(part => !begun.move.arrived.includes(part))
    const file = await open(this.files.pathOf(move.id, 'move')).catch(() => {
      throw new BeginAgain()
    })
    try {
      await eachPart(missing, signal, async (number, both) => {
        const bytes = new Uint8Array(sizeOf(number))
        const { bytesRead } = await file.read(bytes, 0, bytes.length, (number - 1) * CHAT_MOVE_LIMITS.partBytes)
        if (bytesRead !== bytes.length) throw new BeginAgain()
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        await this.line.call(move, both, client => client.call('chatMoves.part', { params: { ...params, part: number }, query: { sha256 } }, { signal: both, retry: false, rawBody: { contentType: CHAT_MOVE_PART_TYPE, bytes } }))
        move.sentBytes += bytes.length
        this.o.changed(this.say())
      })
    } finally {
      await file.close()
    }
    await this.keep(Object.assign(move, { phase: 'wait', step: 'taking' } satisfies Partial<Kept>))
  }

  /** Whether the workspace has its turn already. */
  private isOver(there: ChatMove): boolean {
    if (there.state === 'dropped' || there.state === 'expired') throw new BeginAgain()
    return there.state !== 'uploading'
  }

  private async waitForChat(move: Kept, signal: AbortSignal): Promise<void> {
    const { orgId, workspaceId, orgSlug, organisation, workspace } = move.request.target
    const params = { orgId, workspaceId, moveId: move.cloudId }
    if (move.phase !== 'wait' || move.step !== 'taking') await this.keep(Object.assign(move, { phase: 'wait', step: 'taking', sentBytes: move.bytes } satisfies Partial<Kept>))
    // Asked twice it is the same; after a failure it tries again with what is there
    let { move: there } = await this.line.call(move, signal, client => client.call('chatMoves.finish', { params }, { signal, retry: false }))
    for (let turn = 0; this.isOver(there) && there.state === 'taking'; turn++) {
      if (turn > TAKING_TURNS) throw new MoveStopped('workspace_failed', true)
      await this.line.pause(Math.min(500 * 1.5 ** turn, 5_000), signal)
      there = (await this.line.call(move, signal, client => client.call('chatMoves.get', { params }, { signal, retry: false }))).move
    }
    if (there.state !== 'taken' || !there.chatId) {
      if (there.failure === 'damaged') throw new BeginAgain('failed')
      throw new MoveStopped(there.failure ? FAILURES[there.failure] : 'failed', true)
    }
    const url = chatAddress(move.address, orgSlug, workspaceId, there.chatId)
    this.o.chats.markChatMoved(move.request.sessionId, move.cloudId, {
      id: move.cloudId, way: 'out', at: this.now(), lastMessageId: move.lastMessageId,
      other: { side: 'cloud', chatId: there.chatId, name: workspace, organization: organisation, address: url, workspaceId, orgSlug },
    })
    this.o.log.info(`[chat-move] ${move.id} is there: ${move.bytes} bytes`)
    await this.files.remove(move)
    // In memory until the next one, so that a window that was closed hears of it too
    Object.assign(move, { step: 'done', url, problem: null } satisfies Partial<Kept>)
    this.o.changed(this.say())
  }

  // ── stopping ──────────────────────────────────────────────────────────────

  /** False: the workspace has the chat, or makes it already. */
  private async drop(move: Kept): Promise<boolean> {
    const { orgId, workspaceId } = move.request.target
    try {
      const client = await this.line.client(move.address)
      await client.call('chatMoves.drop', { params: { orgId, workspaceId, moveId: move.cloudId } }, { retry: false })
      delete move.isToDrop
    } catch (error) {
      if (error instanceof PlatformApiError && error.status === 409) return false
      // The right is gone, or the move: what was sent goes by itself after a day. Without a line it is told later
      if (error instanceof PlatformApiError && error.status >= 400 && error.status < 500 && error.status !== 429) delete move.isToDrop
      else {
        move.isToDrop = true
        move.step = 'stopped'
        await this.keep(move)
        void this.dropLater(move)
      }
    }
    return true
  }

  private async dropLater(move: Kept): Promise<void> {
    if (this.running.has(move.id)) return
    const stop = new AbortController()
    const done = (async () => {
      for (let turn = 0; move.isToDrop; turn++) {
        await this.line.pause(PAUSES_MS[Math.min(turn, PAUSES_MS.length - 1)]! * 2, stop.signal)
        const { orgId, workspaceId } = move.request.target
        try {
          await (await this.line.client(move.address)).call('chatMoves.drop', { params: { orgId, workspaceId, moveId: move.cloudId } }, { signal: stop.signal, retry: false })
        } catch (error) {
          if (isAgainLater(error) && turn < 100) continue
          if (error instanceof PlatformApiError && error.status === 409) {
            // It came there before it was stopped: then the person hears where it is
            delete move.isToDrop
            this.running.delete(move.id)
            await this.keep(Object.assign(move, { phase: 'wait', step: 'taking' } satisfies Partial<Kept>))
            this.run(move)
            return
          }
        }
        delete move.isToDrop
        await this.forget(move)
      }
    })().catch(() => {}).finally(() => {
      if (this.running.get(move.id)?.stop === stop) this.running.delete(move.id)
    })
    this.running.set(move.id, { stop, done })
  }

  // ── asking the cloud ──────────────────────────────────────────────────────

  private get home(): string {
    return this.o.home ?? homedir()
  }

  private now(): number {
    return this.o.now?.() ?? Date.now()
  }

  private sayCutOff(id: string, isCutOff: boolean): void {
    if (this.cutOff.has(id) === isCutOff) return
    if (isCutOff) this.cutOff.add(id)
    else this.cutOff.delete(id)
    this.o.changed(this.say())
  }

  private async chat(workspaceId: string, sessionId: string): Promise<ChatToMove> {
    const chat = await this.o.chats.chatToMove(sessionId, workspaceId)
    if (!chat) throw new MoveStopped('no_chat', false)
    return chat
  }

  private async askTargets(remotes: string[]): Promise<MoveTargets> {
    const address = this.o.account.address()
    if (!address) return { state: 'needs_sign_in' }
    try {
      const organisations = await this.o.account.organisations(address)
      if (!organisations) return { state: 'needs_sign_in' }
      const client = await this.line.client(address)
      const found = await Promise.all(organisations.map(async ({ id, slug, name }): Promise<MoveOrganisation | null> => {
        try {
          const { workspaces, repository, mayCreate } = await client.call('chatMoves.targets', { params: { orgId: id }, body: { remotes } }, { retry: false })
          const page = `${address.replace(/\/+$/, '')}/o/${encodeURIComponent(slug)}/agents/new${repository ? `?repository=${encodeURIComponent(repository.fullName)}` : ''}`
          return { id, slug, name, workspaces, repository: repository?.fullName ?? null, newWorkspaceUrl: mayCreate ? page : null }
        } catch (error) {
          // Switched off there, an older cloud, or an organisation that lets nobody in like this
          if (error instanceof PlatformApiError && (error.status === 403 || error.status === 404)) return null
          throw error
        }
      }))
      const offering = found.filter(one => one !== null)
      return offering.length ? { state: 'ok', organisations: offering } : { state: 'off' }
    } catch (error) {
      if (error instanceof CloudNotSignedInError || (error instanceof PlatformApiError && error.status === 401)) return { state: 'needs_sign_in' }
      return { state: 'unreachable' }
    }
  }

  /** Whether the menu names it at all. Asked now and then, never waited for. */
  private askOffer(): Promise<void> {
    const address = this.o.account.address()
    if (this.offer && this.offer.address === address && this.now() - this.offer.at < OFFER_KEPT_MS) return Promise.resolve()
    this.asking ??= (async () => {
      const before = this.say().isOffered
      const { state } = address ? await this.askTargets([]) : { state: 'needs_sign_in' as const }
      // Without a line it stays as it was, and is asked again soon
      if (state === 'unreachable') this.offer = { address, at: this.now() - OFFER_KEPT_MS + 60_000, isOffered: before }
      else this.offer = { address, at: this.now(), isOffered: state === 'ok' }
      if (this.say().isOffered !== before) this.o.changed(this.say())
    })().catch(() => {}).finally(() => { this.asking = null })
    return this.asking
  }
}

const lastMessageOf = (pack: ChatMovePack): string | null => pack.chat.lastMessageId

/** What was sent is not there, or not under this number. A workspace that is gone says so when it is asked again. */
const isGone = (error: unknown): boolean =>
  error instanceof PlatformApiError && (error.status === 404 || ['other_move', 'upload_gone', 'not_uploading', 'parts_missing'].includes(error.reason ?? ''))
