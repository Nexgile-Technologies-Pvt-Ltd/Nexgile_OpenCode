/**
 * The files of one call go through our own store while the call lasts. The time for which the store holds the call up is not the system's: a database
 * that is away for half a minute must not look like a system that did not answer.
 */
import type { SentFile, TakeFile } from '../contracts/index.ts'

/** After this the time of the call goes on whatever the store does. */
const MOST_HELD_MS = 5 * 60_000

export class OwnTime {
  private over = 0
  private since = 0
  /** How many files the store is at now. A minute with two of them is one minute. */
  private files = 0

  constructor(private readonly most = MOST_HELD_MS) {}

  /** So long the store has held the call up until now. */
  readonly heldMs = (): number => Math.min(this.most, this.over + (this.files === 0 ? 0 : performance.now() - this.since))

  /** The bytes come from the system: it is our turn from the beginning, and between two parts. */
  taking = (take: TakeFile): TakeFile => async (about, bytes, most) => {
    const turn = this.turn()
    turn.begin()
    try {
      return await take(about, (async function* () {
        turn.end()
        for await (const part of bytes) {
          turn.begin()
          yield part
          turn.end()
        }
        turn.begin()
      })(), most)
    } finally {
      turn.end()
    }
  }

  /** The bytes go to the system: it is our turn while it waits for the next part. */
  giving(file: SentFile): SentFile {
    const turn = this.turn()
    return { ...file, read: (signal) => timed(file.read(signal), turn) }
  }

  private turn(): Turn {
    let isMine = false
    return {
      begin: () => {
        if (isMine) return
        isMine = true
        if (this.files++ === 0) this.since = performance.now()
      },
      end: () => {
        if (!isMine) return
        isMine = false
        if (--this.files === 0) this.over += performance.now() - this.since
      },
    }
  }
}

interface Turn {
  begin(): void
  end(): void
}

async function* timed(bytes: AsyncIterable<Uint8Array>, turn: Turn): AsyncGenerator<Uint8Array> {
  try {
    turn.begin()
    for await (const part of bytes) {
      turn.end()
      yield part
      turn.begin()
    }
  } finally {
    turn.end()
  }
}
