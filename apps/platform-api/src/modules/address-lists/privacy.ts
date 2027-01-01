/**
 * CTL-4 (#2384) in a person's own export: `address-refusals.json`, when they or their tokens came to an organisation from an address that is not in its
 * list, and `ways-back.json`, the links with which they came in as its Owner; never a link itself. An organisation's export has its list and who was
 * refused (privacy/export-tables.ts). The columns are `EXPORTED_COLUMNS.personal`.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const ADDRESS_LISTS_EXPORT_PART = 'address_lists'

const iso = (at: Date | null): string | null => (at ? new Date(at).toISOString() : null)

export async function addressListsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('address_lists.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'address_lists.export_orgs' },
  )
  const [refusals, ways]: [object[], object[]] = [[], []]
  for (const { id } of orgs) {
    await ctx.db.withOrg(
      id,
      async (tx) => {
        const were = await tx.named('address_lists.export_refusals')<{ firstAt: Date; lastAt: Date }>`
          select org_id as "orgId", refused, caller, app, host(address) as address, user_agent as "userAgent", times, first_at as "firstAt", last_at as "lastAt"
          from org_address_refusals where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by first_at, id`
        const back = await tx.named('address_lists.export_ways')<{ sentAt: Date; usedAt: Date | null; letInUntil: Date | null }>`
          select org_id as "orgId", sent_at as "sentAt", used_at as "usedAt", let_in_until as "letInUntil" from org_address_ways_back where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by sent_at, id`
        refusals.push(...were.map((one) => ({ ...one, firstAt: iso(one.firstAt), lastAt: iso(one.lastAt) })))
        ways.push(...back.map((one) => ({ ...one, sentAt: iso(one.sentAt), usedAt: iso(one.usedAt), letInUntil: iso(one.letInUntil) })))
      },
      { name: 'address_lists.export', userId: ctx.userId },
    )
  }
  ctx.archive.addRedactedJson('address-refusals.json', refusals)
  ctx.archive.addRedactedJson('ways-back.json', ways)
  ctx.count(ADDRESS_LISTS_EXPORT_PART, refusals.length + ways.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerAddressListsExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', ADDRESS_LISTS_EXPORT_PART, addressListsPart)
  isRegistered = true
}
