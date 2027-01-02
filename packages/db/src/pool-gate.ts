/**
 * A counting gate in front of a connection pool. Bun's `SQL` waits without limit for a free connection when every
 * connection is reserved by a transaction; the gate admits at most `max` transactions and makes the others wait at
 * most `acquireTimeoutMs`, then fails with `DbPoolTimeoutError` (answered 503 by the service).
 *
 * A connection that is free again goes to whoever holds the fewest (LST-4). One organisation that starts hundreds of threads at once would else have
 * all of them, and everybody else would wait behind everything it asked for. While nobody else waits it may have them all. Of those that hold the same,
 * it goes to the one whose last turn is the longest ago (END-5): with few connections all may hold one, and one with a thousand questions in the line would
 * else go first until the last of them. What one of them asks goes in the order in which its requests came (`waited.ts`).
 *
 * After an outage everybody asks at once, more than can be served in time. If all of them stood in the line, each would get some of its answers and be
 * given up before the last one: the database works, nobody is served, all come again, and the line never gets shorter (LST-4). So a request that
 * had no turn yet is told at once when its turn would come too late, which costs the database nothing. Those in the line are served to the end.
 *
 * Work that holds a connection sometimes asks for another one, such as work that holds a lock while others write. When all connections were held by such
 * work, each would wait for another one that nobody gives back. So it goes before all others, and the last connection of a pool is for it alone: whoever
 * gets that one asks for no further one, so it comes back, and then the next has its turn (END-5).
 */
import { DbPoolTimeoutError } from './errors.ts'
import { waitedSoFar, type Waited } from './waited.ts'

interface Waiter {
  /** Whose transaction it is: an organisation, or '' for the platform's own. */
  of: string
  /** When it came; for the question of a request, when the request did. */
  since: number
  resolve(): void
  reject(err: Error): void
  timer: ReturnType<typeof setTimeout>
  /** It holds a connection of this pool or of the other one while it waits. */
  holdsOne: boolean
}

/** What one more counts in the averages below: the last fifty or so say how fast the line moves. */
const ONE_MORE = 0.02
/** Whoever is sent away comes again after a second, and the longer it is too much already the later, up to this. */
const AGAIN_MOST_MS = 20_000
/** From this size on a pool can keep its last connection for work that holds one. In a smaller one that would be too much of it. */
const KEEPS_ONE_FROM = 8

function count(those: Map<string, number>, of: string, more: 1 | -1): void {
  const now = (those.get(of) ?? 0) + more
  if (now > 0) those.set(of, now)
  else those.delete(of)
}

/** Those who wait, and whoever came first is the first of them. */
type Line = Waiter[]

/** It nearly always came last. A question of a request that has waited before goes to the place of its request. */
function putIn(line: Line, waiter: Waiter): void {
  let at = line.length
  while (at > 0 && line[at - 1]!.since > waiter.since) at--
  line.splice(at, 0, waiter)
}

export class PoolGate {
  private active = 0
  /** Those who wait and hold none, a line for each `of`. Thousands may wait, and each connection that is free again looks at the first of each line only. */
  private readonly lines = new Map<string, Line>()
  /** Those who wait and hold a connection already. */
  private readonly holding: Line = []
  private inAll = 0
  /** Connections that each one holds now. */
  private readonly held = new Map<string, number>()
  /** When each one had its last turn since somebody waits, as a number that grows. */
  private readonly last = new Map<string, number>()
  private turns = 0
  /** How long a connection is held, on average. */
  private heldMs = 0
  /** How many of the turns are the first one of their request: with every fifth, a request takes five turns. */
  private firstShare = 1
  /** Since when some are sent away; null: nobody waits. */
  private tooManySince: number | null = null
  /** How many connections go to work that holds none. */
  private readonly open: number

  constructor(
    readonly max: number,
    readonly acquireTimeoutMs: number,
    private readonly onChange?: (inUse: number, waiting: number) => void,
    private readonly random: () => number = Math.random,
    /** Whether the last connection is for work that holds one already. Not where no work does that, as in a Runtime, whose tests refuse it. */
    keepsOne = false,
  ) {
    if (!Number.isInteger(max) || max < 1) throw new Error('pool size must be a whole number of at least 1')
    this.open = keepsOne && max >= KEEPS_ONE_FROM ? max - 1 : max
  }

  get inUse(): number {
    return this.active
  }

  get waiting(): number {
    return this.inAll
  }

  /** Wait for a slot; resolves with a release function. `of`: whose transaction it is. `holdsOne`: whoever asks holds a connection already. */
  async acquire(name: string, of = '', holdsOne = false): Promise<() => void> {
    const waited = waitedSoFar()
    const isFirst = !waited?.hadTurnIn.has(this)
    if (this.hasRoom(holdsOne)) {
      this.tooManySince = null
      this.active++
      this.hold(of, 1)
      this.changed()
      return this.turnOf(of, waited, isFirst)
    }
    const before = waited?.ms() ?? 0
    const limitMs = Math.min(this.acquireTimeoutMs, (waited?.mostMs ?? Infinity) - before)
    if (limitMs <= 0) throw new DbPoolTimeoutError(name, Math.round(before), this.againMs())
    // only what somebody waits for and can ask again: a job has nobody who would
    if (waited && isFirst && !holdsOne && this.turnInMs(of) > limitMs) throw new DbPoolTimeoutError(name, 0, this.againMs(), this.inAll)
    const started = performance.now()
    const done = waited?.begin()
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        of,
        since: waited?.begunAt ?? started,
        resolve,
        reject,
        holdsOne,
        timer: setTimeout(() => {
          this.leave(waiter)
          this.changed()
          reject(new DbPoolTimeoutError(name, Math.round(performance.now() - started), this.againMs()))
        }, limitMs),
      }
      this.enter(waiter)
      this.changed()
    }).finally(done)
    return this.turnOf(of, waited, isFirst)
  }

  private hasRoom = (holdsOne: boolean): boolean => this.active < (holdsOne ? this.max : this.open)
  private hold(of: string, more: 1 | -1): void {
    count(this.held, of, more)
    if (this.inAll === 0) this.last.clear()
    else if (more === 1) this.last.set(of, ++this.turns)
  }

  private enter(waiter: Waiter): void {
    const { of, holdsOne } = waiter
    const line = holdsOne ? this.holding : (this.lines.get(of) ?? [])
    if (!holdsOne && line.length === 0) this.lines.set(of, line)
    putIn(line, waiter)
    this.inAll++
  }

  private leave(waiter: Waiter): void {
    const { of, holdsOne } = waiter
    const line = holdsOne ? this.holding : this.lines.get(of)!
    line.splice(line.indexOf(waiter), 1)
    if (!holdsOne && line.length === 0) this.lines.delete(of)
    this.inAll--
  }

  /**
   * When the turn of one more of `of` would come, about: the connections go round between all who wait, and each of those before it needs
   * as many turns as requests need at the moment.
   */
  private turnInMs(of: string): number {
    const all = this.lines.size + (this.lines.has(of) ? 0 : 1)
    const ahead = Math.min(this.inAll, this.holding.length + (this.lines.get(of)?.length ?? 0) * all)
    return (ahead * this.heldMs) / Math.max(this.firstShare, ONE_MORE) / this.open
  }

  /** Later and later while the line does not get shorter, and not for all at the same moment. */
  private againMs(): number {
    this.tooManySince ??= performance.now()
    return 1_000 + this.random() * Math.min(AGAIN_MOST_MS, performance.now() - this.tooManySince)
  }

  private turnOf(of: string, waited: Waited | null, isFirst: boolean): () => void {
    waited?.hadTurnIn.add(this)
    this.firstShare += ((isFirst ? 1 : 0) - this.firstShare) * ONE_MORE
    return this.releaser(of)
  }

  /** The one whose turn it is: who holds one already, then who holds the fewest, and of those who had none for the longest time. */
  private next(): Waiter | undefined {
    if (this.holding.length > 0 && this.hasRoom(true)) return this.holding[0]
    if (!this.hasRoom(false)) return undefined
    let [next, fewest, longest]: [Waiter | undefined, number, number] = [undefined, Infinity, Infinity]
    for (const [of, [first]] of this.lines) {
      const [holds, last] = [this.held.get(of) ?? 0, this.last.get(of) ?? 0]
      if (holds < fewest || (holds === fewest && (last < longest || (last === longest && first!.since < next!.since)))) [next, fewest, longest] = [first, holds, last]
    }
    return next
  }

  private releaser(of: string): () => void {
    let released = false
    const since = performance.now()
    return () => {
      if (released) return
      released = true
      this.heldMs += (performance.now() - since - this.heldMs) * ONE_MORE
      this.hold(of, -1)
      this.active--
      const next = this.next()
      if (next) {
        clearTimeout(next.timer)
        this.leave(next)
        // at once, and not when it goes on: another connection may be free before that
        this.hold(next.of, 1)
        this.active++
      }
      this.changed()
      next?.resolve()
    }
  }

  private changed(): void {
    this.onChange?.(this.active, this.inAll)
  }
}
