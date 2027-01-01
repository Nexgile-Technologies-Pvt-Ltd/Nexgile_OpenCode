/**
 * The desktop app's side of a chat that goes on in the cloud (CLI-5, docs/cloud/move-a-chat.md): it asks where the chat can go,
 * makes the file, sends it in parts, and waits until the workspace has the chat.
 *
 * What it does is written into the app's folder before it is done, so that a move goes on after the app was closed, the
 * computer slept or the train was in a tunnel: under the same number, with only the parts that are missing. One chat moves once
 * at a time. The file lies there only as long as the move needs it, and only its owner can read it.
 */
import type { ChatMoveMark } from '@nexgile/core/types'
import { CHAT_MOVE_LIMITS, CHAT_MOVE_PART_TYPE, chatMoveParts, type ChatMove } from '@nexgile/platform-client/schemas/chat-moves'
import type { ChatMovePack, MoveLook } from '@nexgile/shared/chat-moves/types'
import type { MoveOverview, MoveProblem, MoveRequest, MoveStep, MoveTargets, MoveUnderWay } from '@nexgile/shared/chat-moves/to-cloud'
import { createHash, randomUUID } from 'node:crypto'
import { open, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { ChatToMove } from '../sessions/session-manager/moves'
import { chatAddress, eachPart, FAILURES, MoveStopped, partLength, stoppedBy, systemHere } from './cloud-line'
import { remotesOf } from './git-look'
import { BeginAgain, isGone, MovesUnderWay, type KeptMove, type MovesOptions } from './moves-under-way'
import { MoveOffer } from './offer'
import { lookAtMove, packMove, type AskedFolder } from './send'

export interface ToCloudChats {
  chatToMove(sessionId: string, workspaceId: string): Promise<ChatToMove | null>
  /** The folders in which a chat works; null when there is no such chat. */
  foldersOfChat(sessionId: string, workspaceId: string): string[] | null
  markChatMoved(sessionId: string, moveId: string, mark: ChatMoveMark | null): Promise<void>
}

export interface ToCloudOptions extends MovesOptions {
  chats: ToCloudChats
  /** Something changed that a window shows. */
  changed(overview: MoveOverview): void
  /** The same one for both ways. */
  offer?: MoveOffer
}

/** What is written down of a move. `make`: the file is not whole; `send`: it is, and goes; `wait`: all of it was sent. */
interface Kept extends KeptMove {
  request: MoveRequest
  phase: 'make' | 'send' | 'wait'
  step: MoveStep
  bytes: number
  sentBytes: number
  url: string | null
  lastMessageId: string | null
}

/** A new workspace gets its machine and its repositories first: every 3 seconds, for 15 minutes. */
const WAKING_TURNS = 300
/** The platform tries for about 40 minutes to get the chat into the workspace: every 5 seconds. */
const TAKING_TURNS = 540

export class ChatsToCloud extends MovesUnderWay<Kept> {
  readonly offer: MoveOffer

  constructor(private readonly o: ToCloudOptions) {
    super(o, 'desktop-chat-moves')
    this.offer = o.offer ?? new MoveOffer({ account: o.account, clientName: 'desktop-chat-moves', now: () => this.now(), fetch: o.fetch })
    this.offer.onChanged(() => this.announce())
  }

  async overview(): Promise<MoveOverview> {
    await this.start()
    void this.offer.ask()
    return this.say()
  }

  accountChanged(): void {
    this.offer.accountChanged()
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
    return this.offer.targets([...new Set(remotes)].slice(0, CHAT_MOVE_LIMITS.remotes))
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
    await this.runAgain(move, move.phase === 'make' ? 'packing' : move.phase === 'send' ? 'sending' : 'taking')
    return this.sayOf(move)
  }

  /** Stops it, without a rest there. Null: it is gone. Otherwise the workspace has or makes the chat already. */
  async stop(id: string): Promise<MoveUnderWay | null> {
    await this.start()
    const move = this.moves.get(id)
    if (!move) return null
    return move.step !== 'done' && await this.end(move, () => move.phase !== 'make') ? null : this.sayOf(move)
  }

  private say(): MoveOverview {
    return { isOffered: this.offer.by.length > 0, moves: [...this.moves.values()].filter(move => move.step !== 'stopped').map(move => this.sayOf(move)) }
  }

  private sayOf(move: Kept): MoveUnderWay {
    return {
      id: move.id, workspaceId: move.request.workspaceId, sessionId: move.request.sessionId, target: move.request.target, step: move.step,
      sentBytes: move.sentBytes, bytes: move.bytes, isCutOff: this.isCutOff(move.id), problem: move.problem, canGoOn: move.canGoOn, url: move.url,
    }
  }

  protected announce(): void {
    this.o.changed(this.say())
  }

  protected placeOf(move: Kept): { orgId: string; workspaceId: string } {
    const { orgId, workspaceId } = move.request.target
    return { orgId, workspaceId }
  }

  protected asThere(): Partial<Kept> {
    return { phase: 'wait', step: 'taking' }
  }

  // ── the way ───────────────────────────────────────────────────────────────

  protected async work(move: Kept, signal: AbortSignal): Promise<void> {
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
          await this.keep(move, { phase: 'wait', step: 'taking' })
          continue
        }
        // The same chat, as it is now
        await this.keep(move, { cloudId: randomUUID(), phase: 'make', step: 'packing', bytes: 0, sentBytes: 0 })
      }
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
        await this.setStep(move, 'packing')
        return has
      },
    })
    signal.throwIfAborted()
    await this.keep(move, { phase: 'send', step: 'sending', bytes, lastMessageId: lastMessageOf(pack) })
  }

  private async ask(move: Kept, folders: AskedFolder[], signal: AbortSignal): Promise<string[][]> {
    for (let turn = 0; turn < WAKING_TURNS; turn++) {
      const answer = await this.line.call(move, signal, client => client.call('chatMoves.ask', { params: this.placeOf(move), body: { folders } }, { signal, retry: false }))
      if (answer.state === 'ready') return answer.has
      await this.setStep(move, 'waking')
      await this.line.pause(3_000, signal)
    }
    throw new MoveStopped('workspace_failed', true)
  }

  private async sendParts(move: Kept, signal: AbortSignal): Promise<void> {
    const params = this.paramsOf(move)
    const begun = await this.line.call(move, signal, client => client.call('chatMoves.begin', { params: this.placeOf(move), body: { id: move.cloudId, sizeBytes: move.bytes } }, { signal, retry: false }))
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
        this.announce()
      })
    } finally {
      await file.close()
    }
    await this.keep(move, { phase: 'wait', step: 'taking' })
  }

  /** Whether the workspace has its turn already. */
  private isOver(there: ChatMove): boolean {
    if (there.state === 'dropped' || there.state === 'expired') throw new BeginAgain()
    return there.state !== 'uploading'
  }

  private async waitForChat(move: Kept, signal: AbortSignal): Promise<void> {
    const { workspaceId, orgSlug, organisation, workspace } = move.request.target
    const params = this.paramsOf(move)
    if (move.phase !== 'wait' || move.step !== 'taking') await this.keep(move, { phase: 'wait', step: 'taking', sentBytes: move.bytes })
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
    // First on the disk, then the record of the move goes: a program that ends in between begins here again
    await this.o.chats.markChatMoved(move.request.sessionId, move.cloudId, {
      id: move.cloudId, way: 'out', at: this.now(), lastMessageId: move.lastMessageId,
      other: { side: 'cloud', chatId: there.chatId, name: workspace, organization: organisation, address: url, workspaceId, orgSlug },
    })
    this.o.log.info(`[chat-move] ${move.id} is there: ${move.bytes} bytes`)
    await this.files.remove(move)
    // In memory until the next one, so that a window that was closed hears of it too
    Object.assign(move, { step: 'done', url, problem: null } satisfies Partial<Kept>)
    this.announce()
  }

  private get home(): string {
    return this.o.home ?? homedir()
  }

  private async chat(workspaceId: string, sessionId: string): Promise<ChatToMove> {
    const chat = await this.o.chats.chatToMove(sessionId, workspaceId)
    if (!chat) throw new MoveStopped('no_chat', false)
    return chat
  }
}

const lastMessageOf = (pack: ChatMovePack): string | null => pack.chat.lastMessageId
