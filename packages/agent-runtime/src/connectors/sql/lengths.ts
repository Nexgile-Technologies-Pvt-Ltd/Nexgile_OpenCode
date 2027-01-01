import { MOST_BEFORE_IN, MOST_IN_ONE, speaksOtherwise, tooLarge } from './guard.ts'

/**
 * Looks at the length of each message of PostgreSQL as it begins: one byte says what it is, and four how long, which count themselves. Throws for one that
 * is too long. `isIn`: whether the account was let in, because until then nothing is long.
 */
export function lengthsOf(isIn: () => boolean): (data: Buffer) => void {
  const head = Buffer.alloc(5)
  let known = 0
  let left = 0
  return (data) => {
    for (let at = 0; at < data.length; ) {
      if (left > 0) {
        const step = Math.min(left, data.length - at)
        left -= step
        at += step
        continue
      }
      const step = Math.min(head.length - known, data.length - at)
      data.copy(head, known, at, at + step)
      known += step
      at += step
      if (known < head.length) return
      known = 0
      left = head.readUInt32BE(1) - 4
      if (left < 0 || (!isIn() && left > MOST_BEFORE_IN)) throw speaksOtherwise()
      if (left > MOST_IN_ONE) throw tooLarge(MOST_IN_ONE)
    }
  }
}
