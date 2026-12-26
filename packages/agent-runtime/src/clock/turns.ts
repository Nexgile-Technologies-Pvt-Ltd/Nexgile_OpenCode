/** Long work on the one thread of the program, in pieces: between two of them, everything else goes on. */

const PIECE_MS = 10

export class Turns {
  private since = performance.now()
  constructor(private readonly signal?: AbortSignal) {}

  /** Whether this piece has taken its time. It is asked often, and only then is it worth to wait. */
  get isOver(): boolean {
    return performance.now() - this.since > PIECE_MS
  }

  /** Between two parts of the work. Rejects when the signal has ended the work meanwhile. */
  async rest(): Promise<void> {
    if (!this.isOver) return
    await new Promise((resolve) => setImmediate(resolve))
    this.signal?.throwIfAborted()
    this.since = performance.now()
  }
}

/** Does the work to its end. It says with `yield` where it can rest, and it rests there when its piece has taken its time. */
export async function inTurns<T>(work: Generator<void, T>, turns: Turns): Promise<T> {
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
    if (turns.isOver) await turns.rest()
  }
}

/** The same work at once, for whoever knows that it is short. */
export function atOnce<T>(work: Generator<void, T>): T {
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
  }
}
