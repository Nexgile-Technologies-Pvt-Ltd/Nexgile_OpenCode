/**
 * Two secrets of one connection (CNX-1, #2009): the new one, and the one before that an administrator lets go on for a while. The new one goes first.
 * When the system refuses it, the old one is tried, and then goes first for some minutes, so that not each call is refused once before it works.
 */
import type { OldSecret } from '../secrets/index.ts'
import { CallFailure } from './failure.ts'
import { digestOf } from './http/tokens.ts'
import { SqlFailure } from './sql/failure.ts'

/** After this the new one is tried again. Until then the system may know it. */
export const OLD_FIRST_MS = 5 * 60_000

export class WhichFirst {
  private readonly until = new Map<string, number>()

  constructor(private readonly now: () => Date) {}

  /** What tells two secrets from two others. */
  static keyOf(connection: string, value: string | null, old: OldSecret): string {
    return digestOf(connection, value, old.value)
  }

  isOld(key: string): boolean {
    return (this.until.get(key) ?? 0) > this.now().getTime()
  }

  /** The system did not take this one, so the other one goes first from now on. Calls that run at the same time may all say so. */
  refused(key: string, which: 'new' | 'old', old: OldSecret): void {
    const now = this.now().getTime()
    for (const [other, until] of this.until) if (until <= now) this.until.delete(other)
    if (which === 'old') this.until.delete(key)
    else {
      this.until.set(key, now + OLD_FIRST_MS)
      old.used()
    }
  }
}

/** Null: the old one was for settings that are other ones now. The new one is right, so nobody waits for the old one. */
export function ifUsable<T>(make: () => T): T | null {
  try {
    return make()
  } catch (error) {
    if (error instanceof CallFailure || error instanceof SqlFailure) return null
    throw error
  }
}
