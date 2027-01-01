/**
 * The budgets of groups (CTL-2, docs/cloud/budgets.md, "Groups"), as their page reads and writes them: how each one stands, who is in several groups and where
 * their use counts, and what somebody looks after.
 */
import type { OrgTx } from '@nexgile/db'
import { BUDGET_WORKS, GROUP_BUDGET_LIMITS as L, type BudgetGroup, type GroupBudget, type GroupBudgetList, type GroupsFound, type GroupsLookedAfter, type PersonOfGroups } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { largestEach, raisedBy, stateOf, toUsd, type BudgetRow, type GroupBudgetRow, type Raise } from './budget-rules.ts'
import { inWork, onTheWay, rulesChanged, spansAt, sum, usedByEach, type PersonUsed } from './budget-store.ts'
import { readRaises, spendTimeZone } from './budgets.ts'
import { placesOfAll, readGroupBudgets, type Place } from './spend-groups.ts'
import { groupSubject, sumsOf } from './spend.ts'

interface Row extends GroupBudgetRow {
  name: string
  fromDirectory: boolean
  ownerName: string | null
}

const likeOf = (q: string | undefined): string | null => (q?.trim() ? `%${q.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null)

interface After {
  name: string
  id: string
}
const writeCursor = (after: After): string => Buffer.from(JSON.stringify([after.name, after.id]), 'utf8').toString('base64url')
function readCursor(cursor: string | undefined): After | null {
  if (cursor === undefined) return null
  try {
    const read: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (Array.isArray(read) && read.length === 2 && typeof read[0] === 'string' && !read[0].includes('\0') && typeof read[1] === 'string' && /^[0-9a-f-]{36}$/.test(read[1])) return { name: read[0], id: read[1] }
  } catch {
    // no cursor of ours
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

/** By the name of the group, then in the order in which they were made. */
async function rowsOf(tx: OrgTx, which: { id?: string; ownerId?: string; q?: string | undefined; after?: After | null; limit: number }): Promise<Row[]> {
  const like = likeOf(which.q)
  return tx.named('budgets.groups_page')<Row>`
    select b.id::text as id, coalesce(b.group_id, b.directory_group_id)::text as "groupId", b.share, b.work, b.period, b.amount_microusd::float8 as amount, b.warn_percent as "warnPercent", b.version,
      b.owner_user_id::text as "ownerId", b.created_at as "createdAt", b.updated_at as "updatedAt", coalesce(g.name::text, d.display_name::text) as name, b.group_id is null as "fromDirectory",
      left(coalesce(nullif(u.display_name, ''), u.primary_email, ''), 200) as "ownerName"
    from spend_group_budgets b left join org_groups g on g.org_id = b.org_id and g.id = b.group_id left join org_directory_groups d on d.org_id = b.org_id and d.id = b.directory_group_id
      left join users u on u.id = b.owner_user_id
    where b.org_id = ${tx.orgId} and (${which.id ?? null}::uuid is null or b.id = ${which.id ?? null}::uuid) and (${which.ownerId ?? null}::uuid is null or b.owner_user_id = ${which.ownerId ?? null}::uuid)
      and (${like}::text is null or lower(coalesce(g.name::text, d.display_name::text)) like ${like})
      and (${which.after?.name ?? null}::text is null or (lower(coalesce(g.name::text, d.display_name::text)) collate "C", b.id) > (${which.after?.name ?? null}::text collate "C", ${which.after?.id ?? null}::uuid))
    order by lower(coalesce(g.name::text, d.display_name::text)) collate "C", b.id limit ${which.limit}`
}

/** How each of these stands now. */
async function standing(tx: OrgTx, rows: readonly Row[], now: Date, timeZone: string): Promise<GroupBudget[]> {
  if (rows.length === 0) return []
  const spans = spansAt(now, timeZone)
  const ways = await onTheWay(tx)
  const raises = await readRaises(tx, now)
  const groups = await readGroupBudgets(tx)
  const places = await placesOfAll(tx, groups)
  const people = new Map<string, number>()
  for (const { groups: of } of places.values()) for (const { id } of of) people.set(id, (people.get(id) ?? 0) + 1)
  const sums = await sumsOf(tx, rows.flatMap((b) => [
    { subject: groupSubject(b.groupId), work: b.work, ...spans(b) },
    { subject: groupSubject(b.groupId), work: 'all' as const, ...spans({ period: 'month' }) },
  ]))
  const each = new Map<string, PersonUsed[]>()
  const usedOf = async (b: Row): Promise<PersonUsed[]> => {
    const key = `${b.work}:${b.period}`
    const known = each.get(key) ?? (await usedByEach(tx, b, spans(b), ways))
    each.set(key, known)
    return known
  }
  const exceptions = await tx.named('budgets.groups_exceptions')<{ userId: string; work: string }>`select user_id::text as "userId", work from spend_budgets where org_id = ${tx.orgId} and user_id is not null`
  const excepted = new Set(exceptions.map((e) => `${e.work}:${e.userId}`))
  const out: GroupBudget[] = []
  for (const [i, b] of rows.entries()) {
    const span = spans(b)
    const way = (work: Row['work']) => sum(ways.filter((w) => w.groupId === b.groupId && inWork(work, w.work)))
    const common = {
      id: b.id,
      group: groupJson(b),
      people: people.get(b.groupId) ?? 0,
      share: b.share,
      work: b.work,
      period: b.period,
      amountUsd: toUsd(b.amount),
      warnPercent: b.warnPercent,
      monthUsd: toUsd(sums[2 * i + 1]! + way('all')),
      owner: b.ownerId ? { id: b.ownerId, name: b.ownerName ?? '' } : null,
      startedAt: span.start.toISOString(),
      resetsAt: span.end.toISOString(),
      version: b.version,
      updatedAt: b.updatedAt.toISOString(),
    }
    if (b.share === 'shared') {
      const used = sums[2 * i]! + way(b.work)
      const own = raisedBy(sharedRow(b), null, raises)
      out.push({ ...common, raisedUsd: toUsd(own.raised ?? 0), usedUsd: toUsd(used), holdsFor: common.people, warned: 0, ended: 0, state: stateOf(used, own.amount, b.warnPercent) })
      continue
    }
    const holds = new Set([...places].filter(([userId, place]) => !excepted.has(`${b.work}:${userId}`) && largestEach(groups, place.groups, b.work)?.id === b.id).map(([userId]) => userId))
    const used = (await usedOf(b)).filter((p) => holds.has(p.person.id))
    const states = used.map((p) => stateOf(p.used, raisedBy(eachRow(b), p.person.id, raises).amount, b.warnPercent))
    const [warned, ended] = [states.filter((s) => s === 'warned').length, b.amount === 0 ? holds.size : states.filter((s) => s === 'ended').length]
    out.push({ ...common, raisedUsd: 0, usedUsd: toUsd(used.reduce((n, p) => n + p.used, 0)), holdsFor: holds.size, warned, ended, state: ended > 0 ? 'ended' : warned > 0 ? 'warned' : 'ok' })
  }
  return out
}

const groupJson = (b: Pick<Row, 'groupId' | 'name' | 'fromDirectory'>): BudgetGroup => ({ id: b.groupId, name: b.name, fromDirectory: b.fromDirectory })
const eachRow = (b: GroupBudgetRow): BudgetRow => ({ ...b, scope: 'each_person', userId: null })
const sharedRow = (b: GroupBudgetRow): BudgetRow => ({ ...b, scope: 'group', userId: null, group: { id: b.groupId, name: '', ownerId: b.ownerId } })

export async function listGroupBudgets(tx: OrgTx, now: Date, page: { q?: string | undefined; cursor?: string | undefined }): Promise<GroupBudgetList> {
  const timeZone = await spendTimeZone(tx)
  const rows = await rowsOf(tx, { q: page.q, after: readCursor(page.cursor), limit: L.page + 1 })
  const shown = rows.slice(0, L.page)
  const last = shown.at(-1)
  const [counted] = await tx.named('budgets.groups_count')<{ total: number }>`select count(*)::int as total from spend_group_budgets where org_id = ${tx.orgId}`
  return {
    items: await standing(tx, shown, now, timeZone),
    nextCursor: rows.length > L.page && last ? writeCursor({ name: last.name.toLowerCase(), id: last.id }) : null,
    total: counted!.total,
    several: counted!.total === 0 ? 0 : (await inSeveral(tx)).length,
    timeZone,
  }
}

export async function groupBudgetJson(tx: OrgTx, id: string, now: Date): Promise<GroupBudget> {
  const [budget] = await standing(tx, await rowsOf(tx, { id, limit: 1 }), now, await spendTimeZone(tx))
  if (!budget) throw new ApiError('not_found')
  return budget
}

/** The budgets of groups that somebody decides about. */
export async function lookedAfter(tx: OrgTx, userId: string, now: Date): Promise<GroupsLookedAfter> {
  const timeZone = await spendTimeZone(tx)
  return { budgets: await standing(tx, await rowsOf(tx, { ownerId: userId, limit: L.page }), now, timeZone), timeZone }
}

/** Groups of both kinds whose name fits, those that begin with the words first. */
export async function findGroups(tx: OrgTx, q: string | undefined): Promise<GroupsFound> {
  const like = likeOf(q)
  const begins = like?.slice(1) ?? null
  const rows = await tx.named('budgets.groups_find')<BudgetGroup & { people: number }>`
    select g.id::text as id, g.name, g."fromDirectory", g.people from (
      select id, name::text as name, false as "fromDirectory", (select count(*)::int from org_group_members m where m.org_id = org_groups.org_id and m.group_id = org_groups.id) as people from org_groups where org_id = ${tx.orgId}
      union all
      select d.id, d.display_name::text, true, (select count(*)::int from org_directory_members m join org_directory_people p on p.org_id = m.org_id and p.id = m.person_id and p.active
        join memberships here on here.org_id = p.org_id and here.user_id = p.user_id where m.org_id = d.org_id and m.group_id = d.id)
      from org_directory_groups d where d.org_id = ${tx.orgId}
    ) g where ${like}::text is null or lower(g.name) like ${like}
    order by (${begins}::text is not null and lower(g.name) like ${begins}) desc, lower(g.name), g.id limit ${L.found + 1}`
  return { groups: rows.slice(0, L.found), more: rows.length > L.found }
}

/** Which kind of group it is; null: there is none. */
export async function kindOfGroup(tx: OrgTx, groupId: string): Promise<'made' | 'directory' | null> {
  const [row] = await tx.named('budgets.group_kind')<{ kind: 'made' | 'directory' }>`
    select 'made' as kind from org_groups where org_id = ${tx.orgId} and id = ${groupId} union all select 'directory' from org_directory_groups where org_id = ${tx.orgId} and id = ${groupId}`
  return row?.kind ?? null
}

/** A change of a group's budget: whoever was told of its warning or end may be told again. */
export async function groupBudgetChanged(tx: OrgTx, budgetId: string | null): Promise<void> {
  if (budgetId) await tx.named('budgets.group_notices_again')`delete from spend_group_notices where org_id = ${tx.orgId} and budget_id = ${budgetId}`
  await rulesChanged(tx)
}

/**
 * Before groups are deleted, here or by the company's directory: their budgets go with them. `null`: all groups of the directory. What it returns goes into the
 * audit log, one `budgets.group_deleted` for each, in the same transaction.
 */
export async function budgetsGoWith(tx: OrgTx, groupIds: readonly string[] | null): Promise<Array<AuditDetailsOf<'budgets.group_deleted'>>> {
  const gone = await tx.named('budgets.groups_go')<Pick<GroupBudgetRow, 'groupId' | 'share' | 'work' | 'period' | 'amount'>>`
    delete from spend_group_budgets where org_id = ${tx.orgId} and (${groupIds === null} and directory_group_id is not null or coalesce(group_id, directory_group_id) = any(${`{${(groupIds ?? []).join(',')}}`}::uuid[]))
    returning coalesce(group_id, directory_group_id)::text as "groupId", share, work, period, amount_microusd::float8 as amount`
  if (gone.length > 0) await rulesChanged(tx)
  return gone.map((b) => ({ group_id: b.groupId, share: b.share, work: b.work, period: b.period, amount_usd: toUsd(b.amount), with_group: true }))
}

export async function groupBudgetById(tx: OrgTx, id: string): Promise<GroupBudgetRow | null> {
  return (await rowsOf(tx, { id, limit: 1 }))[0] ?? null
}

interface InSeveral {
  userId: string
  place: Place
}

/** Whoever is in more than one group, one of which has a budget. */
async function inSeveral(tx: OrgTx): Promise<InSeveral[]> {
  const budgets = await readGroupBudgets(tx)
  const withBudget = new Set(budgets.map((b) => b.groupId))
  return [...(await placesOfAll(tx, budgets))].flatMap(([userId, place]) => (place.groups.length > 1 && place.groups.some((g) => withBudget.has(g.id)) ? [{ userId, place }] : []))
}

export async function peopleInSeveral(tx: OrgTx, page: { q?: string | undefined; cursor?: string | undefined; userId?: string }): Promise<{ items: PersonOfGroups[]; nextCursor: string | null }> {
  const after = readCursor(page.cursor)
  const like = likeOf(page.q)
  const found = (await inSeveral(tx)).filter((p) => page.userId === undefined || p.userId === page.userId)
  if (found.length === 0) return { items: [], nextCursor: null }
  const places = new Map(found.map((p) => [p.userId, p.place]))
  const rows = await tx.named('budgets.several')<{ id: string; name: string; key: string; chosen: string | null; exceptions: string[] }>`
    select u.id::text as id, left(coalesce(nullif(u.display_name, ''), u.primary_email, ''), 200) as name, lower(coalesce(nullif(u.display_name, ''), u.primary_email, '')) as key,
      (select coalesce(c.group_id, c.directory_group_id)::text from spend_group_choices c where c.org_id = ${tx.orgId} and c.user_id = u.id) as chosen,
      array(select b.work from spend_budgets b where b.org_id = ${tx.orgId} and b.user_id = u.id) as exceptions
    from users u where u.id = any(${`{${[...places.keys()].join(',')}}`}::uuid[])
      and (${like}::text is null or lower(concat_ws(chr(10), u.display_name, u.primary_email)) like ${like})
      and (${after?.name ?? null}::text is null or (lower(coalesce(nullif(u.display_name, ''), u.primary_email, '')) collate "C", u.id) > (${after?.name ?? null}::text collate "C", ${after?.id ?? null}::uuid))
    order by lower(coalesce(nullif(u.display_name, ''), u.primary_email, '')) collate "C", u.id limit ${L.page + 1}`
  const budgets = await readGroupBudgets(tx)
  const shown = rows.slice(0, L.page)
  const last = shown.at(-1)
  return {
    items: shown.map((r): PersonOfGroups => {
      const { groups, counts } = places.get(r.id)!
      return {
        user: { id: r.id, name: r.name },
        groups: [...groups].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)).slice(0, 100).map(({ id, name, fromDirectory }) => ({ id, name, fromDirectory })),
        countsIn: counts!.id,
        isChosen: r.chosen !== null && r.chosen === counts!.id,
        each: BUDGET_WORKS.flatMap((work) => {
          const held = r.exceptions.includes(work) ? null : largestEach(budgets, groups, work)
          return held ? [{ work, groupId: held.groupId, amountUsd: toUsd(held.amount), period: held.period }] : []
        }),
      }
    }),
    nextCursor: rows.length > L.page && last ? writeCursor({ name: last.key, id: last.id }) : null,
  }
}

/** Says in which of their groups somebody's use counts; null: it follows from the budgets again. */
export async function choose(tx: OrgTx, userId: string, groupId: string | null, by: string, now: Date): Promise<{ person: PersonOfGroups; was: string | null }> {
  const [person] = (await inSeveral(tx)).filter((p) => p.userId === userId)
  if (!person) throw new ApiError('not_found')
  const group = person.place.groups.find((g) => g.id === groupId)
  if (groupId !== null && !group) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.groupId', message: 'is no group that this person is in' }] })
  const [had] = await tx.named('budgets.choice_drop')<{ was: string }>`delete from spend_group_choices where org_id = ${tx.orgId} and user_id = ${userId} returning coalesce(group_id, directory_group_id)::text as was`
  if (group) {
    await tx.named('budgets.choice_keep')`
      insert into spend_group_choices (org_id, user_id, group_id, directory_group_id, chosen_by, chosen_at)
      values (${tx.orgId}, ${userId}, ${group.fromDirectory ? null : group.id}::uuid, ${group.fromDirectory ? group.id : null}::uuid, ${by}, ${now})`
  }
  await rulesChanged(tx)
  const { items } = await peopleInSeveral(tx, { userId })
  return { person: items[0]!, was: had?.was ?? null }
}

