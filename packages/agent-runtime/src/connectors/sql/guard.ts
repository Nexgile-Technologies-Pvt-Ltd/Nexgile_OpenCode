/**
 * What holds each piece of work at a database, whatever system it is: it is ended when nobody waits for it any more or its time is over, at the
 * server too, and whatever it did is taken back.
 */
import type { RowsInto } from '../../contracts/index.ts'
import { MAX_ANSWER_BYTES } from './driver.ts'
import { SqlFailure } from './failure.ts'

export interface Guard {
  signal: AbortSignal
  /** The clock of the session itself, beside the limit that the database has. */
  timeoutMs?: number
  /** Whether the connection can be used after the work. */
  isUsable(): boolean
  /** Nobody waits for the work any more. The connection is of no use from here on, and the server has to end what it does. */
  stop(): void
  /** Takes back everything that the work did, and what it set for the session. */
  undo(): Promise<unknown>
  /** After `undo` failed, or in place of it when the connection is of no use. */
  drop(): void
  failure(error: unknown): unknown
}

export const tooSlow = (): SqlFailure => new SqlFailure('not_known', 'timeout', 'The database ended the read, because it took too long. Ask for fewer rows, or let an administrator add an index.')
export const tooLarge = (mostBytes = MAX_ANSWER_BYTES): SqlFailure => new SqlFailure('refused', 'too_large', `The answer has more than ${Math.round(mostBytes / 1024 / 1024)} MB. Read fewer rows or fewer columns.`)
export const connectionLost = (): SqlFailure => new SqlFailure('not_known', 'connection_lost', 'The connection to the database ended before the answer came.', true)

const UNDO_MS = 2_000

export async function guarded<T>({ signal, timeoutMs, isUsable, stop, undo, drop, failure }: Guard, work: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const stopped = Promise.withResolvers<never>()
  stopped.promise.catch(() => {})
  const end = (reason: Error) => {
    stop()
    stopped.reject(reason)
  }
  const abort = () => end(signal.reason as Error)
  signal.addEventListener('abort', abort, { once: true })
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => end(tooSlow()), timeoutMs)
  try {
    const done = work()
    done.catch(() => {})
    return await Promise.race([done, stopped.promise])
  } catch (error) {
    if (signal.aborted) throw signal.reason
    throw failure(error)
  } finally {
    clearTimeout(timer)
    if (isUsable()) {
      // the answer is there, and does not wait for a server that has stopped to speak
      const late = setTimeout(() => stopped.reject(tooSlow()), UNDO_MS)
      await Promise.race([undo(), stopped.promise]).catch(drop)
      clearTimeout(late)
    } else drop()
    signal.removeEventListener('abort', abort)
  }
}

/** What a database says until it has let an account in has some KB. */
export const MOST_BEFORE_IN = 1024 * 1024
/** One value of a row that is larger is not read: it would stand in the memory of the whole program several times. */
export const MOST_IN_ONE = 64 * 1024 * 1024
const LOOK_MS = 20
/** Another program answers at this address. Its words have no end for a database that waits for the end of them, and would fill the memory of the whole program. */
export const speaksOtherwise = (): SqlFailure => new SqlFailure('not_sent', 'not_reachable', 'What answers at this address does not speak as this database does. Look at the host and the port of the connection.')

/**
 * Opens something within the time that `signal` gives, and closes it again when it comes too late, or when more comes than a database says before it
 * lets somebody in. `lineOf`: the line to it, for a driver that takes whatever comes.
 */
export async function openedInTime<T>(signal: AbortSignal, open: () => Promise<T>, close: () => void, failure: (error: unknown) => unknown, lineOf?: () => { bytesRead?: number } | null | undefined): Promise<T> {
  signal.throwIfAborted()
  const over = Promise.withResolvers<never>()
  over.promise.catch(() => {})
  const stop = () => {
    close()
    over.reject(signal.reason as Error)
  }
  signal.addEventListener('abort', stop, { once: true })
  const look = lineOf && setInterval(() => {
    if ((lineOf()?.bytesRead ?? 0) <= MOST_BEFORE_IN) return
    close()
    over.reject(speaksOtherwise())
  }, LOOK_MS)
  try {
    const opened = open()
    opened.catch(() => {})
    return await Promise.race([opened, over.promise])
  } catch (error) {
    close()
    if (signal.aborted) throw signal.reason
    throw failure(error)
  } finally {
    clearInterval(look)
    signal.removeEventListener('abort', stop)
  }
}

const sizeOf = (row: ReadonlyArray<string | null>): number => row.reduce((sum, cell) => sum + (cell?.length ?? 0), 0)

/** So much waits before it goes on, when the rows go on as they come. */
const PIECE = { rows: 2_000, bytes: 256 * 1024 }

/** For a driver whose rows come by themselves: it reads none of them as long as there is no room. */
export function untilRoom({ room }: Rows, line: { pause(): unknown; resume(): unknown }): void {
  if (room === null) return
  line.pause()
  void room.then(() => line.resume())
}

/** Collects the rows of an answer up to the limit of rows, and refuses one that is too large. With `into`, they go on in pieces and none of them stays here. */
export class Rows {
  private readonly all: Array<Array<string | null>> = []
  private bytes = 0
  private goneOn = { rows: 0, bytes: 0 }
  /** There while whoever takes the rows has enough. A driver that can wait does so before it reads the next ones. */
  room: Promise<void> | null = null

  constructor(private readonly limit: number, private readonly into?: RowsInto) {}

  /** So many were added, and one of them can be more than the limit. */
  get count(): number {
    return this.goneOn.rows + this.all.length
  }

  /** Throws when this row is too much. A driver that gets many rows at once asks with each of them, so that what nobody takes never fills the memory. `before`: the bytes of those that it holds already. */
  bytesWith(row: ReadonlyArray<string | null>, before: number): number {
    const bytes = before + sizeOf(row)
    if (this.bytes + bytes > (this.into?.mostBytes ?? MAX_ANSWER_BYTES)) throw tooLarge(this.into?.mostBytes)
    return bytes
  }

  /** False: there are more rows than the limit, and no other one is needed. */
  add(row: Array<string | null>): boolean {
    const { into } = this
    this.bytes += sizeOf(row)
    if (this.bytes > (into?.mostBytes ?? MAX_ANSWER_BYTES)) throw tooLarge(into?.mostBytes)
    this.all.push(row)
    if (this.count > this.limit) return false
    if (into && (this.all.length >= PIECE.rows || this.bytes - this.goneOn.bytes >= PIECE.bytes)) this.goOn(into)
    return true
  }

  private goOn(into: RowsInto): void {
    const piece = this.all.splice(0, this.limit - this.goneOn.rows)
    if (piece.length === 0) return
    this.goneOn = { rows: this.goneOn.rows + piece.length, bytes: this.bytes }
    const room = into.take(piece) ?? null
    this.room = room
    void room?.then(() => { if (this.room === room) this.room = null })
  }

  /** Only the first ones stay: the others come once more in another order. */
  keepFirst(count: number): void {
    this.bytes -= this.all.splice(count).reduce((sum, row) => sum + sizeOf(row), 0)
  }

  /** When all of them are there. What waits goes on now. */
  get answer(): { rows: Array<Array<string | null>>; more: boolean; next?: Array<string | null> } {
    const more = this.count > this.limit
    if (this.into) this.goOn(this.into)
    const next = this.into ? undefined : this.all[this.limit]
    return { rows: this.into ? [] : this.all.slice(0, this.limit), more, ...(next && { next }) }
  }
}
