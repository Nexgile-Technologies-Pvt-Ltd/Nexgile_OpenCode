/** The one-time code that pairs a program in a customer's network with its row here. It is told once and stored as its hash. */
import { createHash, randomBytes } from 'node:crypto'
import type { SqlFragment, Tx } from '@nexgile/db'

const CODE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** 80 bits, in four groups that a person can read out. */
export function newPairingCode(): string {
  const letters = Array.from(randomBytes(16), (byte) => CODE_LETTERS[byte % 32]!).join('')
  return letters.match(/.{4}/g)!.join('-')
}

export const hashOfCode = (code: string): Uint8Array => createHash('sha256').update(code).digest()

/**
 * Whether whoever asked for the code of a row `r` is still a member (LST-5): somebody who was let go cannot take a code with them, and put a program of
 * their own in the place of the organisation's. A code without a maker is one of ours.
 */
export const isMakerHere = (tx: Pick<Tx, 'fragment'>): SqlFragment =>
  tx.fragment`(r.code_made_by is null or exists (select 1 from memberships m where m.org_id = r.org_id and m.user_id = r.code_made_by and (m.ends_at is null or m.ends_at > now())))`
