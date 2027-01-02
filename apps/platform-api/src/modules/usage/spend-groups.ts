/**
 * The groups whose budgets somebody's work counts in (CTL-2, docs/cloud/budgets.md, "Groups"): those that were made here (`org_groups`) and those of the
 * company's directory (`org_directory_groups`), read when they are asked for, so that whoever joins or leaves one counts there at once.
 *
 * Somebody in several groups counts in one of them for what a group shares, and all their use is recorded for that one: otherwise the groups together would
 * have used more than the organisation. What each of a group may spend is the largest of their groups (`budget-rules.ts`).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { GroupBudgetRow } from './budget-rules.ts'

/** A group that somebody is in now. */
export interface GroupOf {
  id: string
  name: string
  fromDirectory: boolean
  createdAt: Date
}

/** Where somebody's use counts beside the organisation. */
export interface Place {
  groups: readonly GroupOf[]
  /** The one that counts for what a group shares; null: they are in none. */
  counts: GroupOf | null
}

export const NOWHERE: Place = { groups: [], counts: null }

/**
 * The group that counts for somebody: the one that was chosen for them, while they are in it; else the one whose shared budget is the oldest, then the one
 * whose budget for each of its people is, then the oldest group. So a new budget for another group moves nobody who counts in a shared one already.
 */
export function countsIn(groups: readonly GroupOf[], budgets: readonly Pick<GroupBudgetRow, 'groupId' | 'share' | 'createdAt'>[], chosen: string | null): GroupOf | null {
  const first = (id: string, share: GroupBudgetRow['share']): number => Math.min(...budgets.filter((b) => b.groupId === id && b.share === share).map((b) => b.createdAt.getTime()), Number.POSITIVE_INFINITY)
  const order = (g: GroupOf): readonly number[] => [g.id === chosen ? 0 : 1, first(g.id, 'shared'), first(g.id, 'each'), g.createdAt.getTime()]
  return (
    [...groups].sort((a, b) => {
      const [x, y] = [order(a), order(b)]
      for (const [i, n] of x.entries()) if (n !== y[i]) return n < y[i]! ? -1 : 1
      return a.id < b.id ? -1 : 1
    })[0] ?? null
  )
}

/** Who is in which group now: `user_id`, `group_id`, `name`, `from_directory`, `created_at`. Null: everybody. */
export const membershipsOf = (tx: OrgTx, userId: string | null): SqlFragment => tx.fragment`
  select m.user_id, g.id as group_id, g.name::text as name, false as from_directory, g.created_at
  from org_group_members m join org_groups g on g.org_id = m.org_id and g.id = m.group_id
  where m.org_id = ${tx.orgId} and (${userId}::uuid is null or m.user_id = ${userId}::uuid)
  union all
  select p.user_id, d.id, d.display_name::text, true, d.created_at
  from org_directory_people p join memberships here on here.org_id = p.org_id and here.user_id = p.user_id
    join org_directory_members dm on dm.org_id = p.org_id and dm.person_id = p.id join org_directory_groups d on d.org_id = dm.org_id and d.id = dm.group_id
  where p.org_id = ${tx.orgId} and p.active and (${userId}::uuid is null or p.user_id = ${userId}::uuid)`

export async function readGroupBudgets(tx: OrgTx): Promise<GroupBudgetRow[]> {
  return tx.named('budgets.groups_read')<GroupBudgetRow>`
    select id::text as id, coalesce(group_id, directory_group_id)::text as "groupId", share, work, period, amount_microusd::float8 as amount, warn_percent as "warnPercent", version,
      owner_user_id::text as "ownerId", created_at as "createdAt", updated_at as "updatedAt"
    from spend_group_budgets where org_id = ${tx.orgId} order by created_at, id`
}

/** Where a person counts now. `budgets`: those of `readGroupBudgets`. */
export async function placeOf(tx: OrgTx, userId: string | null, budgets: readonly GroupBudgetRow[]): Promise<Place> {
  if (userId === null) return NOWHERE
  const rows = await tx.named('budgets.groups_of')<GroupOf & { chosen: string | null }>`
    select g.group_id::text as id, g.name, g.from_directory as "fromDirectory", g.created_at as "createdAt",
      (select coalesce(c.group_id, c.directory_group_id)::text from spend_group_choices c where c.org_id = ${tx.orgId} and c.user_id = ${userId}) as chosen
    from (${membershipsOf(tx, userId)}) g`
  return { groups: rows, counts: countsIn(rows, budgets, rows[0]?.chosen ?? null) }
}

/** The same for everybody who is in a group, or for these of them. */
export async function placesOfAll(tx: OrgTx, budgets: readonly GroupBudgetRow[], userIds: readonly string[] | null = null): Promise<Map<string, Place>> {
  const these = userIds ? tx.fragment`where g.user_id = any(${`{${userIds.join(',')}}`}::uuid[])` : tx.fragment``
  const rows = await tx.named('budgets.groups_of_all')<GroupOf & { userId: string; chosen: string | null }>`
    select g.user_id::text as "userId", g.group_id::text as id, g.name, g.from_directory as "fromDirectory", g.created_at as "createdAt", coalesce(c.group_id, c.directory_group_id)::text as chosen
    from (${membershipsOf(tx, null)}) g left join spend_group_choices c on c.org_id = ${tx.orgId} and c.user_id = g.user_id ${these}`
  const each = new Map<string, Array<GroupOf & { chosen: string | null }>>()
  for (const { userId, ...group } of rows) each.set(userId, [...(each.get(userId) ?? []), group])
  return new Map([...each].map(([userId, groups]) => [userId, { groups, counts: countsIn(groups, budgets, groups[0]!.chosen) }]))
}

/** Keeps the name of a group that use is recorded for: the report names it when the group is gone. */
export async function keepName(tx: OrgTx, group: GroupOf): Promise<void> {
  await tx.named('budgets.group_name')`
    insert into spend_groups (org_id, id, name, from_directory) values (${tx.orgId}, ${group.id}, ${group.name.slice(0, 256)}, ${group.fromDirectory})
    on conflict (org_id, id) do update set name = excluded.name where spend_groups.name <> excluded.name`
}
