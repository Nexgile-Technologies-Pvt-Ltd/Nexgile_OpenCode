/** What a person has seen of the short tours, in Studio (LIB-5), in the company map (PRV-5) and in Cowork (LST-6): one table, `user_tours` (migration 0520), of which everybody reads and writes only what is theirs. */
import type { OrgTx } from '@nexgile/db'
import type { StudioTourLeft, StudioToursSeen } from '@nexgile/platform-client'
import type { z } from 'zod'

type Row = StudioToursSeen['tours'][number] & { quiet: boolean }

/** `names`: the tours of the part that asks. Somebody who wants no tour to come by itself said so for all of them. */
export async function toursOf(tx: OrgTx, userId: string, names: readonly string[]): Promise<StudioToursSeen> {
  const rows = await tx.named('tours.of_person')<Row>`select tour, step, address, quiet from user_tours where user_id = ${userId} order by tour`
  return { tours: rows.filter(({ tour }) => names.includes(tour)).map(({ tour, step, address }) => ({ tour, step, address })), quiet: rows.some(({ quiet }) => quiet) }
}

export async function keepTour(tx: OrgTx, userId: string, tour: string, { step, address, quiet }: z.output<typeof StudioTourLeft>): Promise<void> {
  await tx.named('tours.keep')`
    insert into user_tours (user_id, tour, step, address, quiet) values (${userId}, ${tour}, ${step}, ${address}, ${quiet})
    on conflict (user_id, tour) do update set step = excluded.step, address = excluded.address, quiet = user_tours.quiet or excluded.quiet, changed_at = now()`
}
