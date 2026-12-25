/** The one-time code that pairs a program in a customer's network with its row here. It is told once and stored as its hash. */
import { createHash, randomBytes } from 'node:crypto'

const CODE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** 80 bits, in four groups that a person can read out. */
export function newPairingCode(): string {
  const letters = Array.from(randomBytes(16), (byte) => CODE_LETTERS[byte % 32]!).join('')
  return letters.match(/.{4}/g)!.join('-')
}

export const hashOfCode = (code: string): Uint8Array => createHash('sha256').update(code).digest()
