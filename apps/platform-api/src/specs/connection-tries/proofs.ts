/**
 * SWI-2 (#2272): what is left of a try in which every step was seen (`connection_proofs`): the system, when, with which version of the product
 * and what each step counted. No secret, no name and no content, and nothing of the organisation where it was tried, so it stays when that is
 * deleted. flags/store.ts asks it before a connection is switched on for everybody.
 */
import { TRY_PLACES, TRY_SWITCHES, type TryPlace, type TrySeen } from '@nexgile/platform-client'
import type { Tx } from '@nexgile/db'

export interface ProofStep {
  id: string
  seen: TrySeen[]
  at: string
}
export interface ProofRow {
  id: string
  place: TryPlace
  /** Of `TRY_CODE`, as it was then. */
  codeVersion: number
  version: string
  at: Date
  triedBy: string | null
  steps: ProofStep[]
}

/** The systems behind a switch; none for every other flag. */
export const placesOf = (key: string): TryPlace[] => TRY_PLACES.filter((place) => TRY_SWITCHES[place] === key)

/** The newest proof of each system. */
export async function newestProofs(tx: Tx): Promise<ReadonlyMap<TryPlace, ProofRow>> {
  const rows = await tx.named('specs.connection_tries.proofs')<ProofRow>`
    select distinct on (place) id, place, code_version as "codeVersion", version, at, tried_by as "triedBy", steps from connection_proofs order by place, at desc, id desc`
  return new Map(rows.map((row) => [row.place, row]))
}

export async function insertProof(tx: Tx, proof: ProofRow): Promise<void> {
  await tx.named('specs.connection_tries.prove')`
    insert into connection_proofs (id, place, code_version, version, at, tried_by, steps)
    values (${proof.id}, ${proof.place}, ${proof.codeVersion}, ${proof.version}, ${proof.at}, ${proof.triedBy}, ${{ steps: proof.steps }}::jsonb -> 'steps')`
}
