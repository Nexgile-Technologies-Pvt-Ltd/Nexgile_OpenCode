/**
 * What holds each piece of work at a database, whatever system it is: it is ended when nobody waits for it any more or its time is over, at the
 * server too, and whatever it did is taken back.
 */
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
export const tooLarge = (): SqlFailure => new SqlFailure('refused', 'too_large', `The answer has more than ${MAX_ANSWER_BYTES / 1024 / 1024} MB. Read fewer rows or fewer columns.`)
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

/** Opens something within the time that `signal` gives, and closes it again when it comes too late. */
export async function openedInTime<T>(signal: AbortSignal, open: () => Promise<T>, close: () => void, failure: (error: unknown) => unknown): Promise<T> {
  signal.throwIfAborted()
  const over = Promise.withResolvers<never>()
  over.promise.catch(() => {})
  const stop = () => {
    close()
    over.reject(signal.reason as Error)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const opened = open()
    opened.catch(() => {})
    return await Promise.race([opened, over.promise])
  } catch (error) {
    close()
    if (signal.aborted) throw signal.reason
    throw failure(error)
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

const sizeOf = (row: ReadonlyArray<string | null>): number => row.reduce((sum, cell) => sum + (cell?.length ?? 0), 0)

/** Collects the rows of an answer up to the limit of rows, and refuses one that is too large. */
export class Rows {
  readonly all: Array<Array<string | null>> = []
  private bytes = 0

  constructor(private readonly limit: number) {}

  /** False: there are more rows than the limit, and no other one is needed. */
  add(row: Array<string | null>): boolean {
    this.bytes += sizeOf(row)
    if (this.bytes > MAX_ANSWER_BYTES) throw tooLarge()
    this.all.push(row)
    return this.all.length <= this.limit
  }

  /** Only the first ones stay: the others come once more in another order. */
  keepFirst(count: number): void {
    this.bytes -= this.all.splice(count).reduce((sum, row) => sum + sizeOf(row), 0)
  }

  get answer(): { rows: Array<Array<string | null>>; more: boolean } {
    return { rows: this.all.slice(0, this.limit), more: this.all.length > this.limit }
  }
}
