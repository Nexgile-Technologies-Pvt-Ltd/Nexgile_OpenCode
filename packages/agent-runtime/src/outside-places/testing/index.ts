/** A list of sessions without a database, for the tests of a place alone. */
import { randomUUID } from 'node:crypto'
import type { SessionEnder, SessionsOfPlace } from '../sessions.ts'

export class MadeUpSessions implements SessionsOfPlace {
  /** Those that nobody has ended yet. */
  readonly open = new Map<string, string | null>()
  readonly seconds: number[] = []

  constructor(private readonly ender: SessionEnder) {}

  async begin(seconds: number) {
    const id = randomUUID()
    this.seconds.push(seconds)
    this.open.set(id, null)
    let ending: Promise<void> | null = null
    return {
      id,
      isMade: async (theirs: string) => void this.open.set(id, theirs),
      end: (wasRefused = false) => (ending ??= (async () => {
        const theirs = this.open.get(id)
        if (!wasRefused) for (const one of theirs ? [theirs] : await this.ender.find(id)) await this.ender.end(one)
        this.open.delete(id)
      })()),
    }
  }
}
