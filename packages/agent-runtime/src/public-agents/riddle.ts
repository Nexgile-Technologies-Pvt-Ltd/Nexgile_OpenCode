/**
 * A riddle for the browser (#2177): a number behind which the digest of a text begins with so many zeros. No picture, nothing to click, and
 * nobody else is asked. Whoever begins one talk does not notice it; whoever begins thousands pays for each of them.
 *
 * The riddle holds everything that is needed to check it, with a seal of the Runtime. Each opens the door once: the visitor who came with it stands
 * in the database under its number.
 */
import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { RIDDLE_MS } from './limits.ts'

export interface Riddle {
  /** What the browser puts in front of its number. */
  text: string
  bits: number
}

const secretOf = ({ keys, current }: RuntimeKeys): Uint8Array => new Uint8Array(hkdfSync('sha256', keys.get(current)!, new Uint8Array(0), 'riddles for visitors', 32))
const sealOf = (keys: RuntimeKeys, head: string, for_: string): string => createHmac('sha256', secretOf(keys)).update(`${head} ${for_}`).digest('base64url').slice(0, 27)

/** `whom`: the opened agent and the network, so nobody solves riddles for others. */
export function makeRiddle(keys: RuntimeKeys, { whom, bits, now }: { whom: string; bits: number; now: Date }): Riddle {
  const head = `${Bun.randomUUIDv7()}.${(now.getTime() + RIDDLE_MS).toString(36)}.${bits}`
  return { text: `${head}.${sealOf(keys, head, whom)}`, bits }
}

export function zerosOf(digest: Uint8Array): number {
  let zeros = 0
  for (const byte of digest) {
    if (byte !== 0) return zeros + Math.clz32(byte) - 24
    zeros += 8
  }
  return zeros
}

/** The number of the riddle when the answer is right. `atLeast`: an easier one from a quieter moment does not count now. */
export function solvedRiddle(keys: RuntimeKeys, { text, answer, whom, atLeast, now }: { text: string; answer: string; whom: string; atLeast: number; now: Date }): string | null {
  const [id, until, bits, seal, ...more] = text.split('.')
  if (seal === undefined || more.length > 0 || !/^\d{1,2}$/.test(bits!) || !/^[0-9a-z]{1,12}$/.test(answer)) return null
  const right = Buffer.from(sealOf(keys, `${id}.${until}.${bits}`, whom))
  const given = Buffer.from(seal)
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null
  if (Number.parseInt(until!, 36) < now.getTime() || Number(bits) < atLeast) return null
  return zerosOf(createHash('sha256').update(`${text}:${answer}`).digest()) >= Number(bits) ? id! : null
}
