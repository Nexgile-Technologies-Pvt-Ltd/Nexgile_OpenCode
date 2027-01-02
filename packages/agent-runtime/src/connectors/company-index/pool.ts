/**
 * The connections to one database that stay open for the next question. They go when nobody has asked for a while, or when the settings or the
 * secret have changed.
 */
import { IndexAway, StoreProblem } from '../../search/stores/index.ts'
import { within } from '../deadline.ts'
import type { secretOf } from '../sql/secret.ts'
import type { Around } from './line.ts'
import { type CompanyIndexSettings, wayOf } from './settings.ts'

export const USUAL_AT_ONCE = 5
export const IDLE_MS = 60_000

/** What a line of one of them needs to be opened. */
export interface Opening {
  settings: CompanyIndexSettings
  /** Read again for each new connection, because a token of the machine is good for an hour. */
  password: () => Promise<string>
}

/** One database, for one connection of an area. */
export interface Database<Line> {
  /** `around`: how long it may take, and whether something may be changed there. */
  with<T>(signal: AbortSignal, around: Around, title: string, work: (line: Line) => Promise<T>): Promise<T>
  /** What its error means, in a sentence that holds nothing of what was searched. */
  problem(error: unknown, title: string): Error
  close(): void
}

/** The same account in the words of every other database. */
export const asDatabase = ({ host, database, user, sign_in: signIn }: CompanyIndexSettings): Parameters<typeof secretOf>[0] => ({ system: 'postgresql', host: host!, database: database!, user: user!, sign_in: wayOf(signIn) === 'certificate' ? 'certificate' : 'password' })


/** The line was there, and has gone in the middle of a question. */
export const cutOff = (title: string): IndexAway => new IndexAway('connection_lost', `${title} ended the connection before it had answered.`, true)

export abstract class Pool<S> {
  private free: Array<{ session: S; since: number }> = []
  private open = 0
  private readonly waiting: Array<() => void> = []
  private readonly sweep: ReturnType<typeof setInterval>
  private isClosed = false

  constructor(private readonly most: number) {
    this.sweep = setInterval(() => this.sweepIdle(), IDLE_MS / 4)
    this.sweep.unref?.()
  }

  protected abstract make(signal: AbortSignal): Promise<S>
  protected abstract end(session: S): void
  /** False after the database, or something on the way there, has cut the line. */
  protected abstract stands(session: S): boolean

  protected async lent<T>(signal: AbortSignal, title: string, work: (session: S) => Promise<T>): Promise<T> {
    this.takeOut(({ session }) => !this.stands(session))
    while (this.open >= this.most && this.free.length === 0) await this.turn(signal)
    signal.throwIfAborted()
    const kept = this.free.pop()
    if (!kept) this.open++
    let session: S | null = kept?.session ?? null
    let isGood = false
    let isEnded = false
    /** Once: whoever gave up has ended it already when the question comes back, and the line itself says so only later. */
    const end = (): void => {
      if (session === null || isEnded) return
      isEnded = true
      this.end(session)
    }
    signal.addEventListener('abort', end, { once: true })
    try {
      session ??= await this.make(signal)
      const result = await within(work(session), signal)
      isGood = true
      return result
    } catch (error) {
      // the database said no, and the line is as good as before
      isGood = error instanceof StoreProblem
      const isCut = !isGood && !(error instanceof IndexAway) && !signal.aborted && session !== null && !this.stands(session)
      throw isCut ? cutOff(title) : error
    } finally {
      signal.removeEventListener('abort', end)
      if (isGood && !this.isClosed && session !== null) this.free.push({ session, since: performance.now() })
      else {
        this.open--
        end()
      }
      this.waiting.shift()?.()
    }
  }

  /** Until a line is free. Whoever does not wait any more takes no turn away from the others. */
  private async turn(signal: AbortSignal): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    this.waiting.push(resolve)
    try {
      await within(promise, signal)
    } catch (error) {
      const at = this.waiting.indexOf(resolve)
      if (at >= 0) this.waiting.splice(at, 1)
      else this.waiting.shift()?.()
      throw error
    }
  }

  private sweepIdle(): void {
    const from = performance.now() - IDLE_MS
    this.takeOut(({ since }) => since < from)
  }
  private takeOut(isOver: (kept: { session: S; since: number }) => boolean): void {
    const [over, stay] = [this.free.filter(isOver), this.free.filter((kept) => !isOver(kept))]
    this.free = stay
    for (const { session } of over) {
      this.open--
      this.end(session)
    }
  }

  close(): void {
    this.isClosed = true
    clearInterval(this.sweep)
    this.takeOut(() => true)
  }
}
