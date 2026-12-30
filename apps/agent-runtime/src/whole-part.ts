/**
 * What a whole Runtime may take at most, over all of its areas, when somebody runs it for others (RDY-8, docs/agents/hosted-runtime.md#limits). The machine of a hosted Runtime gives these limits, by the size
 * that the customer has ordered. Every other Runtime has none.
 *
 * - **Runs at a time**: the next ones wait in line, and none is lost (`RunPlaces`).
 * - **Storage**: the database and the files. When it is full, nothing new begins and no file is taken in. What is at work goes on.
 * - **People**: how many have used it within 30 days. The next one cannot sign in. An administrator always can.
 * - **Requests of programs in a minute**: the next one hears when it may come again. Those of action workers do not count, because they belong to runs that are at work.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { type AdminTx, countPeopleSince, countRunsAtWork, type ObjectStore, type Store, type WholeRoom } from '@nexgile/agent-runtime/store'
import { MostOfHour, type PlacesUse, RunPlaces } from '@nexgile/agent-runtime/triggers'
import { HttpError } from './http/errors.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'

export interface WholeLimits {
  runs: number
  bytes: number
  people: number
  callsInAMinute: number
}

export interface WholeOptions {
  limits: WholeLimits
  /** Areas whose runs need no place: the one with which it is looked whether the Runtime works. */
  without: readonly string[]
  /** How many bytes each of them takes. Of the files, everything is counted, so it is asked seldom. */
  measure: { database(): Promise<number>; files(): Promise<number> }
}

/** Numbers alone: this leaves the Runtime. */
export interface WholeUse {
  runs: PlacesUse & { limit: number }
  /** Null: nobody has measured it yet. */
  bytes: { now: number | null; limit: number }
  people: { now: number; limit: number }
  /** In the fullest minute of the last hour: how many were taken, and how many were sent back. */
  calls: { most: number; refused: number; limit: number }
}

const MINUTE_MS = 60_000
export const PEOPLE_DAYS = 30
const PEOPLE_MS = PEOPLE_DAYS * 24 * 60 * MINUTE_MS
/** The files are counted anew after this time, and sooner when it matters. What was written since then is added. */
const FILES_MS = 60 * MINUTE_MS
const FILES_SOON_MS = 5 * MINUTE_MS
/** From here on it matters. */
const NEARLY = 0.8

export class Whole implements WholeRoom {
  readonly places: RunPlaces
  readonly part: Part
  private database: number | null = null
  private files: number | null = null
  private filesAt = Number.NEGATIVE_INFINITY
  /** Bytes that were written since the files were counted, and whether some were deleted. */
  private written = 0
  private isLess = false
  private wasFull = false
  private readonly calls: CallsInAMinute
  private readonly refused = new MostOfHour()

  constructor(private readonly options: WholeOptions, private readonly of: { store(): Store; clock(): Clock; log: Log }) {
    const { limits, without } = options
    this.places = new RunPlaces({ most: limits.runs, without, count: () => of.store().asAdministrator((tx) => countRunsAtWork(tx, without), 'whole.runs') })
    this.calls = new CallsInAMinute(limits.callsInAMinute, { now: () => of.clock().now() })
    const stopped = new AbortController()
    let loop = Promise.resolve()
    this.part = {
      name: 'whole',
      start: async () => {
        loop = this.run(stopped.signal)
      },
      stop: async () => {
        stopped.abort()
        await loop
      },
    }
  }

  // --- Storage ----------------------------------------------------------------------------------------------------------------------------

  hasRoom(bytes = 1): boolean {
    const { now, limit } = this.bytes
    return now === null || now + bytes <= limit
  }

  private get bytes(): WholeUse['bytes'] {
    return { now: this.database === null || this.files === null ? null : this.database + this.files + this.written, limit: this.options.limits.bytes }
  }

  /** The same store. What goes through it is counted. */
  counted(objects: ObjectStore): ObjectStore {
    return {
      kind: objects.kind,
      get: (key) => objects.get(key),
      check: () => objects.check(),
      put: async (key, bytes) => {
        await objects.put(key, bytes)
        this.written += bytes.byteLength
      },
      delete: async (key) => {
        await objects.delete(key)
        this.isLess = true
      },
      deleteUnder: async (prefix) => {
        const deleted = await objects.deleteUnder(prefix)
        if (deleted > 0) this.isLess = true
        return deleted
      },
    }
  }

  /** Looks how much there is now. */
  async look(): Promise<void> {
    const { measure, limits } = this.options
    this.database = await measure.database()
    const since = performance.now() - this.filesAt
    if (since >= FILES_MS || (since >= FILES_SOON_MS && (this.isLess || (this.bytes.now ?? 0) > limits.bytes * NEARLY))) {
      const { written } = this
      this.isLess = false
      this.files = await measure.files()
      this.filesAt = performance.now()
      this.written -= written
    }
    const isFull = !this.hasRoom()
    if (isFull !== this.wasFull) this.of.log[isFull ? 'warn' : 'info'](isFull ? 'whole_storage_full' : 'whole_storage_has_room', { bytes: this.bytes.now, limit: limits.bytes })
    this.wasFull = isFull
  }

  private async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      await this.look().catch((err: unknown) => this.of.log.warn('whole_not_measured', errorWords(err)))
      await pause(this.of.clock(), MINUTE_MS, signal).catch(() => {})
    }
  }

  // --- People -----------------------------------------------------------------------------------------------------------------------------

  /** Whether this person may come in: they were here within the last days, or there is a place. Holds until the end of the transaction. */
  async hasPlaceFor(tx: AdminTx, person: { issuer: string; subject: string }): Promise<boolean> {
    const { people, isAmong } = await countPeopleSince(tx, { issuer: person.issuer, since: this.peopleSince }, person)
    return isAmong || people < this.options.limits.people
  }

  private get peopleSince(): Date {
    return new Date(this.of.clock().now().getTime() - PEOPLE_MS)
  }

  // --- Requests of programs ---------------------------------------------------------------------------------------------------------------

  /** Before anybody knows who calls. Throws when the minute is full already. */
  askForCall(): void {
    const seconds = this.calls.isFull()
    if (seconds !== null) this.tooManyCalls(seconds)
  }

  /** It has shown who it is: what a stranger sends takes nothing away from the programs of the Runtime. */
  countCall(): void {
    this.calls.count()
  }

  private tooManyCalls(seconds: number): never {
    const { most } = this.calls
    if (this.calls.refuse()) this.of.log.warn('whole_too_many_calls', { mostInAMinute: most })
    this.refused.saw(this.calls.refused)
    const message = `Programs have sent ${most} requests to this Runtime in this minute. That is the most that it takes. Ask again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`
    throw new HttpError('too_many', message, { reason: 'runtime_calls', headers: { 'retry-after': String(seconds) } })
  }

  // --- What is used -----------------------------------------------------------------------------------------------------------------------

  async used(issuer: string | null): Promise<WholeUse> {
    const { limits } = this.options
    const people = issuer === null ? 0 : (await this.of.store().asAdministrator((tx) => countPeopleSince(tx, { issuer, since: this.peopleSince }), 'whole.people')).people
    return {
      runs: { ...(await this.places.used()), limit: limits.runs },
      bytes: this.bytes,
      people: { now: people, limit: limits.people },
      calls: { most: this.calls.hour.most, refused: this.refused.most, limit: limits.callsInAMinute },
    }
  }
}

/** A minute here is a minute of the clock, as with `DoorLimit`. */
class CallsInAMinute {
  readonly hour = new MostOfHour()
  refused = 0
  private minute = Number.NaN
  private went = 0

  constructor(readonly most: number, private readonly clock: Pick<Clock, 'now'>) {}

  /** After so many seconds the next minute begins, when this one is full. Null: it is not. */
  isFull(): number | null {
    const now = this.clock.now().getTime()
    const minute = Math.floor(now / MINUTE_MS)
    if (minute !== this.minute) Object.assign(this, { minute, went: 0, refused: 0 })
    return this.went < this.most ? null : Math.ceil(((minute + 1) * MINUTE_MS - now) / 1_000)
  }

  count(): void {
    this.hour.saw(++this.went)
  }

  /** Whether it is the first one of this minute. */
  refuse(): boolean {
    return ++this.refused === 1
  }
}
