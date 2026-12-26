/**
 * Large values come into the memory a few at a time (#1650). While one is read, looked at and written down, it takes many times its own size,
 * and many of them at the same moment would end the program for everybody.
 */
import { NotNow } from '../contracts/index.ts'
import { type Attempt, attemptAtWork } from './step-at-work.ts'

/** From so many bytes on, a value is large. Nearly all answers of business systems are far below it. */
export const LARGE_BYTES = 1_000_000

/** So many at the same time, in the order in which they came. */
export class AtOnce {
  private inside = 0
  private readonly line: Array<() => void> = []

  constructor(private readonly most: number) {}

  /** What to call at the end, when there is room at once. A second call of that does nothing. */
  now(): (() => void) | null {
    if (this.inside >= this.most) return null
    this.inside++
    return this.ending()
  }

  /** Resolves when it is the turn of whoever asks. */
  async turn(): Promise<() => void> {
    const end = this.now()
    if (end) return end
    await new Promise<void>((resolve) => this.line.push(resolve))
    return this.ending()
  }

  private ending(): () => void {
    let isOver = false
    return () => {
      if (isOver) return
      isOver = true
      // the next one takes the place, so that nobody comes in between
      const next = this.line.shift()
      if (next) next()
      else this.inside--
    }
  }
}

/**
 * A step found a large answer, and there is no room for it now. The engine does it once more when there is: a system would not wait so long with
 * the rest of its answer, and the time of the step would go by.
 */
export class NoRoom extends NotNow {
  constructor() {
    super('There is no room for a large answer now.')
  }
}

const answers = new AtOnce(3)
const canBeRepeated = new WeakSet<Attempt>()
const hasRoom = new WeakSet<Attempt>()

/** What this step does can be done once more, because it only reads. All others take their large answers as they come: there are few of them. */
export function onlyReads(): void {
  const attempt = attemptAtWork()
  if (attempt) canBeRepeated.add(attempt)
}

/** For whoever sees that an answer is large. Throws `NoRoom` when too many are in the memory. The step has its room until its result is kept. */
export function roomForLarge(): void {
  const attempt = attemptAtWork()
  if (!attempt || !canBeRepeated.has(attempt) || hasRoom.has(attempt)) return
  const end = answers.now()
  if (!end) throw new NoRoom()
  hasRoom.add(attempt)
  attempt.whenOver(end)
}

/** For the attempt after a `NoRoom`: resolves when it has room. */
export async function waitForRoom(attempt: Attempt): Promise<void> {
  const end = await answers.turn()
  hasRoom.add(attempt)
  attempt.whenOver(end)
}
