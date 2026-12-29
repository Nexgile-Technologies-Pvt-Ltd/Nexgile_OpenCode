/**
 * Whom somebody stands in for, and who stands in for them (SGN-8, docs/specs/deputies.md): the rows of `person_deputies`
 * that hold at one moment. Each reader asks in the transaction of what it does, with the moment it does it, so a right
 * is gone with its last day although nothing runs then. One step only: the deputy of a deputy stands in for the deputy
 * and for nobody else. Rights are not decided here (approver-rules.ts: `deputyMayApprove`).
 */
import { forNobody, type OrgTx, type SqlFragment } from '@nexgile/db'
import type { FlagKey } from '../../flags/registry.ts'
import type { AppDeps } from '../../http/deps.ts'
import { uuidArray } from '../work-items/rules.ts'

/** The kill switch: while off nobody stands in for anybody, and what a deputy approved before stays. */
export const DEPUTIES_FLAG = 'specs.deputies' satisfies FlagKey

/** The moment at which deputies count, or null while they are switched off. */
export type DeputiesAt = Date | null

interface DeputiesEnv {
  now: () => number
  /** OPS-16's switches; every one is on without it (tests). */
  flagEnabled?: ((key: FlagKey, ctx: { orgId: string; userId?: string }) => boolean) | undefined
}

export const deputiesAt = (env: DeputiesEnv, orgId: string): DeputiesAt => ((env.flagEnabled?.(DEPUTIES_FLAG, { orgId }) ?? true) ? new Date(env.now()) : null)

/** `deputiesAt` of a request or a job. */
export const deputiesNow = (deps: Pick<AppDeps, 'now' | 'flags'>, orgId: string): DeputiesAt => deputiesAt({ now: deps.now, flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx) }, orgId)

/** Somebody at the other end of a deputy's time, and its last day. */
export interface StandIn {
  userId: string
  displayName: string | null
  until: string
}

/** The rows that hold at `at`, for a project (null: whichever); both people are members of the organisation. */
const holding = (tx: OrgTx, at: Date, projectId: string | null) => tx.fragment`
  person_deputies d
    join memberships away on away.org_id = d.org_id and away.user_id = d.user_id
    join memberships here on here.org_id = d.org_id and here.user_id = d.deputy_user_id
  where d.org_id = ${tx.orgId} and d.starts_at <= ${at} and d.ends_at > ${at}
    and (${projectId}::uuid is null or d.project_ids is null or ${projectId}::uuid = any(d.project_ids))`

/** One entry for each person: two times that overlap count to the later last day. */
function once<T extends StandIn>(rows: readonly T[], keyOf: (row: T) => string): T[] {
  const seen = new Map<string, T>()
  for (const row of rows) {
    const known = seen.get(keyOf(row))
    if (!known) seen.set(keyOf(row), row)
    else if (known.until < row.until) known.until = row.until
  }
  return [...seen.values()]
}

/** The people `userId` stands in for on a project at `at`, the longest standing first. */
export async function standsInFor(tx: OrgTx, userId: string, projectId: string, at: DeputiesAt): Promise<StandIn[]> {
  if (!at) return []
  const rows = await tx.named('specs.deputies.stands_in_for')<StandIn>`
    select d.user_id::text as "userId", (select left(u.display_name, 200) from users u where u.id = d.user_id) as "displayName", d.ends_on::text as until
    from ${holding(tx, at, projectId)} and d.deputy_user_id = ${userId}
    order by d.starts_at, d.id`
  return once(rows, (r) => r.userId)
}

/** For whom `userId` stands in now on a project, as an array of ids in a query. */
export const stoodInFor = (tx: OrgTx, userId: string, projectId: string, at: DeputiesAt): SqlFragment =>
  at ? tx.fragment`array(select d.user_id from ${holding(tx, at, projectId)} and d.deputy_user_id = ${userId}::uuid)` : tx.fragment`'{}'::uuid[]`

/** Who stands in for each of `userIds` on a project at `at` (only those who have somebody). */
export async function deputiesOf(tx: OrgTx, userIds: readonly string[], projectId: string, at: DeputiesAt): Promise<Map<string, StandIn[]>> {
  if (!at || userIds.length === 0) return new Map()
  const rows = await tx.named('specs.deputies.deputies_of')<StandIn & { forUserId: string }>`
    select d.user_id::text as "forUserId", d.deputy_user_id::text as "userId",
      (select left(u.display_name, 200) from users u where u.id = d.deputy_user_id) as "displayName", d.ends_on::text as until
    from ${holding(tx, at, projectId)} and d.user_id = any(${uuidArray(userIds)}::uuid[])
    order by d.starts_at, d.id`
  const out = new Map<string, StandIn[]>()
  for (const { forUserId, ...deputy } of once(rows, (r) => `${r.forUserId}:${r.userId}`)) out.set(forUserId, [...(out.get(forUserId) ?? []), deputy])
  return out
}

async function namesOf(tx: OrgTx, userIds: readonly string[]): Promise<Map<string, string | null>> {
  if (userIds.length === 0) return new Map()
  const rows = await tx.named('specs.deputies.names')<{ id: string; name: string | null }>`
    select id::text as id, left(display_name, 200) as name from users where id = any(${uuidArray(userIds)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.name]))
}

/**
 * The deputies of the people a request goes to, who hear of it too, with whom they stand in for: "You stand in for Kim".
 * Never somebody the request goes to anyway, nor `except`; once for each deputy, for the first person of theirs for whom
 * they `mayAct`.
 */
export async function deputiesToTell(
  tx: OrgTx,
  recipients: readonly string[],
  projectId: string,
  at: DeputiesAt,
  { except = [], mayAct = () => true }: { except?: readonly (string | null | undefined)[]; mayAct?: (deputyId: string, userId: string) => boolean } = {},
): Promise<Array<{ userId: string; forUserId: string; forName: string | null }>> {
  if (!at || recipients.length === 0) return []
  // whoever asks: a guest who gives somebody a point sees neither that they are away nor who stands in (SGN-10)
  const { found, names } = await forNobody(tx, async () => {
    const found = await deputiesOf(tx, recipients, projectId, at)
    return { found, names: await namesOf(tx, [...found.keys()]) }
  })
  const told = new Set<string | null | undefined>([...recipients, ...except])
  return [...found].flatMap(([forUserId, deputies]) =>
    deputies.flatMap(({ userId }) => {
      if (told.has(userId) || !mayAct(userId, forUserId)) return []
      told.add(userId)
      return [{ userId, forUserId, forName: names.get(forUserId) ?? null }]
    }),
  )
}

/** Somebody left the organisation: nobody stands in for them, and they for nobody. */
export async function forgetDeputiesOf(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('specs.deputies.left')`delete from person_deputies where org_id = ${tx.orgId} and (user_id = ${userId} or deputy_user_id = ${userId})`
}
