/**
 * What somebody looked after is kept with their name beside the id, because an organisation no longer reads the account of a person who left it
 * (docs/specs/handover.md). Somebody who came back, or who passed things on and is still there, can have another name from today: they have it
 * here too then (../privacy/renamed.ts). Whoever is away keeps the name that the organisation knew.
 */
import type { Db } from '@nexgile/db'
import type { Renamed } from '../privacy/person-name.ts'
import { registerRenameStep } from '../privacy/renamed.ts'

export async function renameInHandover(db: Db, userId: string, { now }: Renamed): Promise<number> {
  const rows = await db.system(
    'privacy.deletion',
    (tx) => tx.named('handover.renamed')<{ id: string }>`
      update handover_things h set from_name = ${now} where h.from_user_id = ${userId} and h.from_name is distinct from ${now}
        and (exists (select 1 from memberships m where m.org_id = h.org_id and m.user_id = ${userId}) or exists (select 1 from org_guests g where g.org_id = h.org_id and g.user_id = ${userId}))
      returning h.id`,
    { name: 'handover.renamed' },
  )
  return rows.length
}

export const registerHandoverRenameStep = (): void => registerRenameStep('handover.person', renameInHandover)
