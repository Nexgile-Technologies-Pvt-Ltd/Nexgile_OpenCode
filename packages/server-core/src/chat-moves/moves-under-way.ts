/**
 * Moves of chats that this computer drives, to the cloud (`to-cloud.ts`) and from there (`to-computer.ts`): each one goes on until its
 * chat is there, also after the app was closed, the computer slept or nobody answered. What it does is written into the app's folder before it is
 * done. One that is stopped leaves nothing in the cloud either; without a line that is told later.
 */
import { PlatformApiError } from '@nexgile/platform-client/errors'
import type { MoveProblem } from '@nexgile/shared/chat-moves/to-cloud'
import { CloudLine, isAgainLater, KeptMoves, kindOf, PAUSES_MS, stoppedBy, type MovesAccount, type MovesLog } from './cloud-line'

export interface MovesOptions {
  folder: string
  account: MovesAccount
  log: MovesLog
  fetch?: typeof fetch
  now?: () => number
  home?: string
  /** Of the pauses, for tests. */
  timeScale?: number
}

export interface KeptMove {
  version: 1
  /** The window's number of it, and the name of its files. */
  id: string
  /** Its number in the cloud. A new one, when what was stored there is gone and the move begins again. */
  cloudId: string
  address: string
  step: string
  problem: MoveProblem | null
  canGoOn: boolean
  /** The person stopped it, and the cloud does not know yet. */
  isToDrop?: true
}

interface Running { stop: AbortController; done: Promise<void> }

/** What is stored of it is not there any more, or damaged: the move begins again under a new number. */
export class BeginAgain extends Error {
  constructor(readonly problem: MoveProblem = 'too_late') {
    super(problem)
  }
}

export abstract class MovesUnderWay<Kept extends KeptMove> {
  protected readonly moves = new Map<string, Kept>()
  protected readonly line: CloudLine
  protected readonly files: KeptMoves<Kept>
  private readonly running = new Map<string, Running>()
  /** Those that nobody answers at this moment. */
  private readonly cutOff = new Set<string>()
  private loaded: Promise<void> | null = null

  constructor(private readonly base: MovesOptions, clientName: string) {
    this.files = new KeptMoves(base.folder, base.log)
    this.line = new CloudLine({ account: base.account, clientName, cutOff: (id, isCutOff) => this.sayCutOff(id, isCutOff), fetch: base.fetch, timeScale: base.timeScale })
  }

  /** Brings the move to its end, from wherever it is. */
  protected abstract work(move: Kept, signal: AbortSignal): Promise<void>
  /** Something changed that a window shows. */
  protected abstract announce(): void
  /** Where it is in the cloud. */
  protected abstract placeOf(move: Kept): { orgId: string; workspaceId: string }
  /** It was stopped, and its chat is there all the same: how it goes on. */
  protected abstract asThere(): Partial<Kept>

  /** Goes on with what the app was doing when it was closed. */
  start(): Promise<void> {
    this.loaded ??= (async () => {
      for (const move of await this.files.load()) this.moves.set(move.id, move)
      for (const move of this.moves.values()) {
        if (move.isToDrop) void this.dropLater(move)
        else if (move.step !== 'failed') this.run(move)
      }
    })()
    return this.loaded
  }

  /** For tests and the end of the app: nothing is stopped in the cloud. */
  async close(): Promise<void> {
    for (const running of this.running.values()) running.stop.abort()
    await Promise.all([...this.running.values()].map(running => running.done))
  }

  protected now(): number {
    return this.base.now?.() ?? Date.now()
  }

  protected isCutOff(id: string): boolean {
    return this.cutOff.has(id)
  }

  protected async keep(move: Kept, changes: Partial<Kept> = {}): Promise<void> {
    Object.assign(move, changes)
    this.moves.set(move.id, move)
    await this.files.write(move)
    this.announce()
  }

  protected async setStep(move: Kept, step: Kept['step']): Promise<void> {
    if (move.step !== step) await this.keep(move, { step } as Partial<Kept>)
  }

  protected run(move: Kept): void {
    if (this.running.has(move.id)) return
    const stop = new AbortController()
    const done = this.work(move, stop.signal).catch(error => {
      if (stop.signal.aborted) return
      const { problem, canGoOn } = stoppedBy(error)
      this.base.log.warn(`[chat-move] ${move.id} stopped while it was ${move.step}: ${problem} (${kindOf(error)})`)
      return this.keep(move, { step: 'failed', problem, canGoOn } as Partial<Kept>)
    }).catch(error => this.base.log.warn(`[chat-move] ${move.id}: ${error instanceof Error ? error.name : 'error'}`)).finally(() => this.running.delete(move.id))
    this.running.set(move.id, { stop, done })
  }

  /** Until it is over, or stopped itself. */
  protected async ended(id: string): Promise<void> {
    await this.running.get(id)?.done
  }

  /** Goes on where it stopped, from this step. */
  protected async runAgain(move: Kept, step: Kept['step']): Promise<void> {
    // A window hears of the failure while that is still written down
    if (move.step === 'failed') await this.ended(move.id)
    if (move.step !== 'failed' || !move.canGoOn) return
    await this.keep(move, { problem: null, canGoOn: false, step } as Partial<Kept>)
    this.run(move)
  }

  /** Stops it. False: its chat is there, or will be in a moment, and it goes on. `isStored`: the cloud knows of it. */
  protected async end(move: Kept, isStored: () => boolean): Promise<boolean> {
    const running = this.running.get(move.id)
    running?.stop.abort()
    await running?.done
    // It was there in the same moment
    if (move.step === 'done') return false
    if (isStored() && !(await this.drop(move))) {
      await this.keep(move, { ...this.asThere(), problem: null, canGoOn: false } as Partial<Kept>)
      this.run(move)
      return false
    }
    move.step = 'stopped'
    this.base.log.info(`[chat-move] ${move.id} was stopped`)
    if (!move.isToDrop) await this.forget(move)
    this.announce()
    return true
  }

  protected async forget(move: Kept): Promise<void> {
    this.moves.delete(move.id)
    await this.files.remove(move)
  }

  /** Whether nothing comes of what was stored under its number any more. False: the other side has the chat, or makes it already. */
  protected async isThrownAway(move: Kept, signal: AbortSignal): Promise<boolean> {
    try {
      await this.line.call(move, signal, client => client.call('chatMoves.drop', { params: this.paramsOf(move) }, { signal, retry: false }))
      return true
    } catch (error) {
      if (error instanceof PlatformApiError && error.status === 409) return false
      if (isGone(error)) return true
      throw error
    }
  }

  protected paramsOf(move: Kept): { orgId: string; workspaceId: string; moveId: string } {
    return { ...this.placeOf(move), moveId: move.cloudId }
  }

  /** False: the other side has the chat, or makes it already. */
  private async drop(move: Kept): Promise<boolean> {
    try {
      const client = await this.line.client(move.address)
      await client.call('chatMoves.drop', { params: this.paramsOf(move) }, { retry: false })
      delete move.isToDrop
    } catch (error) {
      if (error instanceof PlatformApiError && error.status === 409) return false
      // The right is gone, or the move: what was sent goes by itself after a day. Without a line it is told later
      if (error instanceof PlatformApiError && error.status >= 400 && error.status < 500 && error.status !== 429) delete move.isToDrop
      else {
        await this.keep(move, { isToDrop: true, step: 'stopped' } as Partial<Kept>)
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
        try {
          await (await this.line.client(move.address)).call('chatMoves.drop', { params: this.paramsOf(move) }, { signal: stop.signal, retry: false })
        } catch (error) {
          if (isAgainLater(error) && turn < 100) continue
          if (error instanceof PlatformApiError && error.status === 409) {
            // It came there before it was stopped: then the person hears where it is
            delete move.isToDrop
            this.running.delete(move.id)
            await this.keep(move, this.asThere())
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

  private sayCutOff(id: string, isCutOff: boolean): void {
    if (this.cutOff.has(id) === isCutOff) return
    if (isCutOff) this.cutOff.add(id)
    else this.cutOff.delete(id)
    this.announce()
  }
}

/** What was stored is not there, or not under this number. A workspace that is gone says so when it is asked again. */
export const isGone = (error: unknown): boolean =>
  error instanceof PlatformApiError && (error.status === 404 || ['other_move', 'upload_gone', 'not_uploading', 'parts_missing', 'move_over'].includes(error.reason ?? ''))
