/** Long work on the one thread of a program or of a page, in pieces: between two of them, everything else goes on. */

const PIECE_MS = 10
type Later = (work: () => void) => unknown
/** Node.js and Bun have it, and a browser does not. There a timer does the same, a little later. */
const { setImmediate } = globalThis as { setImmediate?: Later }
const later: Later = setImmediate ?? ((work) => setTimeout(work, 0))

export class Turns {
  private since = performance.now()
  private readonly signal: AbortSignal | undefined
  constructor(signal?: AbortSignal) {
    this.signal = signal
  }

  /** Whether this piece has taken its time. It is asked often, and only then is it worth to wait. */
  get isOver(): boolean {
    return performance.now() - this.since > PIECE_MS
  }

  /** Between two parts of the work. Rejects when the signal has ended the work meanwhile. */
  async rest(): Promise<void> {
    if (!this.isOver) return
    await new Promise<void>((resolve) => later(resolve))
    this.signal?.throwIfAborted()
    this.since = performance.now()
  }
}
