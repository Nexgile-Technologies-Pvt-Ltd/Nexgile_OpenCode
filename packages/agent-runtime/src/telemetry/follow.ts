/**
 * Brings every new event of the record to a receiver (CNS-5), beside the runs and never in their way: the events wait in the database, so
 * one that is away gets everything later, and a restart loses nothing. An event can come twice, after an answer that got lost.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { deleteOldUnsent, deleteUnsentEvents, leaveReceiver, listAreasWithUnsent, listUnsentEvents, takeReceiver, type AreaTx, type ReceiverName, type Store, type UnsentEvent } from '../store/index.ts'
import { NotSent } from './post.ts'

export interface Receiver {
  readonly name: ReceiverName
  /** An event that waits for longer is given up. Without it, all of them wait for as long as it takes. */
  readonly keepMs?: number
  /**
   * Sends events of one area, and calls `had` for those that the receiver has, with what has to be written in the same transaction: it is
   * written once for each event, whatever happens. It rejects when the rest has to be sent later. Those that are gone are among them, so that
   * they can be skipped.
   */
  send(areaId: string, events: readonly UnsentEvent[], had: Had, signal: AbortSignal): Promise<void>
}

export type Had = (events: readonly UnsentEvent[], and?: (tx: AreaTx) => Promise<void>) => Promise<void>

export interface FollowerOptions {
  store: Store
  clock: Clock
  /** The name of this program among several with the same database. */
  program: string
  receiver: Receiver
  /** The receiver did not take something: at the first time, and then at each hour of it. */
  onAway(away: { receiver: ReceiverName; code: string; since: Date; areas: string[] }): void
  onBack(back: { receiver: ReceiverName; awayMs: number }): void
  /** It took something: for the first time since the start of this program, or since it was away. */
  onWorks?(receiver: ReceiverName): void
  /** They waited for too long. */
  onGivenUp(given: { receiver: ReceiverName; events: number }): void
  /** Something is wrong here and not at the receiver, such as a database that is away. */
  onError(err: unknown): void
}

/** Another program goes on with the same events, because this one stood still for longer than it may take. */
class Overtaken extends Error {}

/** How often it looks for something new. */
const LOOK_MS = 2000
/** Of several programs, the next one goes on so long after the end of the one that sent. Longer than any sending takes. */
const TAKEN_MS = 60_000
const FIRST_WAIT_MS = 1000
const LONGEST_WAIT_MS = 60_000
const SAY_AGAIN_MS = 3_600_000
const AT_ONCE = 200

/** Remembers that a receiver is away, so that it is said at once and then once an hour, and once when it is back. */
export class Away {
  private away: { since: Date; said: number; code: string } | null = null
  private isWell = false

  constructor(private readonly options: Pick<FollowerOptions, 'clock' | 'onAway' | 'onBack' | 'onWorks'>) {}

  /** True when it was said now. */
  isAway(receiver: ReceiverName, code: string, areas: string[]): boolean {
    const now = this.options.clock.now()
    this.isWell = false
    this.away ??= { since: now, said: Number.NEGATIVE_INFINITY, code }
    if (now.getTime() - this.away.said < SAY_AGAIN_MS && this.away.code === code) return false
    Object.assign(this.away, { said: now.getTime(), code })
    this.options.onAway({ receiver, code, since: this.away.since, areas })
    return true
  }

  isBack(receiver: ReceiverName): void {
    if (!this.isWell) this.options.onWorks?.(receiver)
    this.isWell = true
    if (!this.away) return
    this.options.onBack({ receiver, awayMs: this.options.clock.now().getTime() - this.away.since.getTime() })
    this.away = null
  }
}

export class Follower {
  private readonly over = new AbortController()
  private working: Promise<void> = Promise.resolve()
  private takenUntil = 0
  private readonly away: Away
  private waitMs = FIRST_WAIT_MS

  constructor(private readonly options: FollowerOptions) {
    this.away = new Away(options)
  }

  /** This program sends now, and no other one. */
  get isTaken(): boolean {
    return this.takenUntil > this.options.clock.now().getTime()
  }

  start(): void {
    this.working = this.run()
  }

  /** Ends it. What was not sent is sent by the next program. */
  async stop(): Promise<void> {
    this.over.abort()
    await this.working
    if (this.takenUntil > 0) await this.options.store.asAdministrator((tx) => leaveReceiver(tx, this.name, this.options.program), 'telemetry.leave').catch(() => {})
  }

  /** Sends what is there now. False: another program does it. It rejects when the receiver does not take something. */
  async sendAll(): Promise<boolean> {
    const { store, receiver } = this.options
    for (;;) {
      if (!(await this.take())) return false
      const areas = await store.asAdministrator((tx) => listAreasWithUnsent(tx, receiver.name), 'telemetry.areas')
      if (areas.length === 0) return true
      for (const areaId of areas) {
        this.over.signal.throwIfAborted()
        if (!(await this.take())) return false
        const events = await store.inArea(areaId, (tx) => listUnsentEvents(tx, receiver.name, AT_ONCE), 'telemetry.read')
        const had: Had = async (some, and) => {
          if (some.length === 0) return
          await store.inArea(areaId, async (tx) => {
            const waited = await deleteUnsentEvents(tx, receiver.name, some.map(({ id }) => id))
            if (!and) return
            // what it counts would count twice. Those that the other program does not have yet wait on, and are counted with the next ones
            if (waited < new Set(some.map(({ id }) => id)).size) throw new Overtaken()
            await and(tx)
          }, 'telemetry.sent')
        }
        try {
          await receiver.send(areaId, events, had, this.over.signal)
        } catch (err) {
          if (err instanceof Overtaken) {
            this.takenUntil = 0
            return false
          }
          if (err instanceof NotSent && this.away.isAway(this.name, err.code, areas)) await this.giveUp()
          throw err
        }
        this.away.isBack(this.name)
      }
    }
  }

  private get name(): ReceiverName {
    return this.options.receiver.name
  }

  private async run(): Promise<void> {
    const { signal } = this.over
    while (!signal.aborted) {
      let wait = LOOK_MS
      try {
        await this.sendAll()
        this.waitMs = FIRST_WAIT_MS
      } catch (err) {
        if (signal.aborted) return
        if (!(err instanceof NotSent)) this.options.onError(err)
        wait = this.waitMs
        this.waitMs = Math.min(this.waitMs * 2, LONGEST_WAIT_MS)
      }
      await pause(this.options.clock, wait, signal).catch(() => {})
    }
  }

  /** Takes the receiver for this program, or keeps it. It asks the database once in a while, and not for each batch. */
  private async take(): Promise<boolean> {
    const now = this.options.clock.now()
    if (this.takenUntil - now.getTime() > TAKEN_MS / 2) return true
    const until = new Date(now.getTime() + TAKEN_MS)
    const isTaken = await this.options.store.asAdministrator((tx) => takeReceiver(tx, this.name, { by: this.options.program, now, until }), 'telemetry.take')
    this.takenUntil = isTaken ? until.getTime() : 0
    return isTaken
  }

  private async giveUp(): Promise<void> {
    const { store, clock, receiver } = this.options
    if (receiver.keepMs === undefined) return
    const before = new Date(clock.now().getTime() - receiver.keepMs)
    const events = await store.asAdministrator((tx) => deleteOldUnsent(tx, this.name, before), 'telemetry.give-up')
    if (events > 0) this.options.onGivenUp({ receiver: this.name, events })
  }
}
