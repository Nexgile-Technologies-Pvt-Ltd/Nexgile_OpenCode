/** The one-time code that pairs a program in a customer's network with its row here. It is told once and stored as its hash. */
import { createHash, randomBytes } from 'node:crypto'
import type { SqlFragment, Tx } from '@nexgile/db'
import { acrossOrganisations, type Actions, isActiveRow, memberMayAcross } from '../authz/own-roles.ts'

const CODE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** 80 bits, in four groups that a person can read out. */
export function newPairingCode(): string {
  const letters = Array.from(randomBytes(16), (byte) => CODE_LETTERS[byte % 32]!).join('')
  return letters.match(/.{4}/g)!.join('-')
}

export const hashOfCode = (code: string): Uint8Array => createHash('sha256').update(code).digest()

/**
 * Whether whoever asked for the code of a row `r` is still a member and may still do this (LST-5): somebody who was let go, or is no Admin any more, cannot take
 * a code with them, and put a program of their own in the place of the organisation's. A code without a maker is one of ours. `codeOrgs` first, for the own roles.
 */
export const isMakerHere = (tx: Pick<Tx, 'fragment'>, actions: Actions): SqlFragment =>
  tx.fragment`(r.code_made_by is null or exists (
    select 1 from memberships m where m.org_id = r.org_id and m.user_id = r.code_made_by and ${isActiveRow(tx)} and ${memberMayAcross(tx, actions)}))`

/** Says to the database whether own roles count where this code was made, for the transaction that pairs with it. */
export async function codeOrgs(tx: Pick<Tx, 'named'>, rows: ReadonlyArray<{ orgId: string }>): Promise<void> {
  await acrossOrganisations(tx, rows.map(({ orgId }) => orgId))
}
