/**
 * Long work on the one thread of the program, in pieces: between two of them, everything else goes on.
 *
 * All such work of the program shares one piece at a time. When each had its own, hundreds of letters that came at once were looked at for ten milliseconds each before anybody else was heard, and the
 * program did not even say for seconds that it is alive. Those who wait for their next piece take turns by whom they work for.
 */
import { ByTurns } from './by-turns.ts'
import { forWhom } from './for-whom.ts'

export { atOnce } from '@nexgile/agent-spec/orders'

const PIECE_MS = 10
/** What takes no longer than this does not wait for its turn: a run has dozens of such moments, and would wait for every one of them... */
const MOMENT_MS = 2
/** ...as long as all of them together have not taken more than this. */
const MOST_AT_ONCE_MS = 50
/** Of what is for the same one, the work that began first comes to its end first. What takes longer than this stands behind everything that is short. */
const SHORT_MS = 50

interface Waiting {
  /** Who has the smaller one goes first. */
  place: number
  go(): void
  isGone: boolean
}
const line = new ByTurns<Waiting>()
/** What all such work has taken since everything else had its turn. */
let taken = 0
let isPlanned = false
let count = 0
const BEHIND_ALL = 2 ** 50

function plan(): void {
  if (isPlanned) return
  isPlanned = true
  setImmediate(() => {
    isPlanned = false
    taken = 0
    let next = line.shift()
    while (next?.isGone) next = line.shift()
    next?.go()
    if (line.length > 0) plan()
  })
}

export class Turns {
  private since = performance.now()
  /** Of this work, in all its pieces. */
  private inAll = 0
  private readonly number = ++count
  constructor(private readonly signal?: AbortSignal) {}

  /** Whether this piece has taken its time. It is asked often, and only then is it worth to wait. */
  get isOver(): boolean {
    return performance.now() - this.since > (this.inAll === 0 && taken >= PIECE_MS ? MOMENT_MS : PIECE_MS)
  }

  /** Between two parts of the work. Rejects when the signal has ended the work meanwhile. */
  async rest(): Promise<void> {
    if (!this.isOver) return
    this.ends()
    await this.turn()
  }

  /** A piece begins. Null: now, in this moment. When too many others have had theirs just now, it waits until everything else went on. */
  begins(): Promise<void> | null {
    if (taken >= MOST_AT_ONCE_MS) return this.turn()
    this.since = performance.now()
    return null
  }

  /** So much was done since the piece began. */
  ends(): void {
    // whoever waited for something else in the middle of a piece did not work for all of that time
    const ms = Math.min(performance.now() - this.since, 10 * PIECE_MS)
    taken += ms
    this.inAll += ms
    plan()
  }

  private async turn(): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    const mine: Waiting = { place: this.inAll < SHORT_MS ? this.number : BEHIND_ALL + ++count, go: resolve, isGone: false }
    const leave = (): void => {
      mine.isGone = true
      resolve()
    }
    line.push(forWhom(), mine, (other) => other.place > mine.place)
    plan()
    this.signal?.addEventListener('abort', leave, { once: true })
    await promise
    this.signal?.removeEventListener('abort', leave)
    this.signal?.throwIfAborted()
    this.since = performance.now()
  }
}

/** Does the work to its end. It says with `yield` where it can rest, and it rests there when its piece has taken its time. */
export async function inTurns<T>(work: Generator<void, T>, turns: Turns): Promise<T> {
  const waits = turns.begins()
  // not even a moment in between, or all that come together would begin together
  if (waits) await waits
  try {
    for (;;) {
      const step = work.next()
      if (step.done) return step.value
      if (turns.isOver) await turns.rest()
    }
  } finally {
    turns.ends()
  }
}
