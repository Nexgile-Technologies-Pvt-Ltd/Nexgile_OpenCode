/** SWI-2 (#2272): the rows of the tries (`connection_tries`, `connection_try_steps`). Everything here runs across organisations, for whoever runs the product (SYSTEM_DB_USES.md). */
import type { TryOrganization, TryPlace, TrySeen, TryWrong } from '@nexgile/platform-client'
import type { Tx } from '@nexgile/db'
import { acrossTheirOrganisations, memberMayAcross } from '../../authz/own-roles.ts'
import { TRY_CODE } from './code.ts'
import type { Look } from './plan.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface Going {
  id: string
  place: TryPlace
  organization: TryOrganization
  since: Date
  by: string | null
  /** The organisation was deleted in the meantime. */
  isGone: boolean
}
export interface StepRow {
  tryId: string
  step: string
  state: 'waiting' | 'failed' | 'passed'
  seen: TrySeen[]
  wrong: TryWrong | null
  times: number
  at: Date
  codeVersion: number
  version: string
}

/** One change of a system's try at a time, before the lock of its switch. */
export const lockPlace = async (tx: Tx, place: TryPlace): Promise<void> => {
  await tx.named('specs.connection_tries.lock')`select pg_advisory_xact_lock(hashtextextended(${`connection_try:${place}`}, 0))`
}

/** The tries that go on, one for each system at the most. */
export const goingTries = (tx: Tx): Promise<Going[]> =>
  tx.named('specs.connection_tries.going')<Going>`
    select t.id, t.place, jsonb_build_object('id', o.id, 'slug', o.slug, 'name', o.name) as organization, t.started_at as since, u.display_name as by, o.deleted_at is not null as "isGone"
    from connection_tries t join organizations o on o.id = t.org_id left join users u on u.id = t.started_by where t.ended_at is null`

/** What the steps of a try saw with the code that runs: an earlier code proves nothing for it. */
export const stepsOf = async (tx: Tx, tries: readonly Pick<Going, 'id' | 'place'>[]): Promise<StepRow[]> => {
  if (tries.length === 0) return []
  const rows = await tx.named('specs.connection_tries.steps')<StepRow>`
    select try_id as "tryId", step, state, seen, wrong, times, at, code_version as "codeVersion", version from connection_try_steps where try_id = any(${tries.map((t) => t.id)}::uuid[])`
  const place = new Map(tries.map((t) => [t.id, t.place]))
  return rows.filter((row) => row.codeVersion === TRY_CODE[place.get(row.tryId)!].version)
}

export async function insertTry(tx: Tx, o: { id: string; orgId: string; place: TryPlace; by: string; at: Date }): Promise<void> {
  await tx.named('specs.connection_tries.start')`insert into connection_tries (org_id, id, place, started_by, started_at) values (${o.orgId}, ${o.id}, ${o.place}, ${o.by}, ${o.at})`
}

export async function endTry(tx: Tx, id: string, how: 'passed' | 'given_up', at: Date): Promise<void> {
  await tx.named('specs.connection_tries.end')`update connection_tries set ended_at = ${at}, ended_how = ${how} where id = ${id} and ended_at is null`
}

/** What was seen once in a try stays seen, whatever a later look says: the last step of some takes away what the first one looks at. */
export async function keepStep(tx: Tx, o: { orgId: string; tryId: string; step: string; look: Look; isQuestion: boolean; at: Date; codeVersion: number; version: string }): Promise<void> {
  const { look } = o
  const wrong = look.state === 'passed' ? null : look.wrong
  await tx.named('specs.connection_tries.keep_step')`
    insert into connection_try_steps as s (org_id, try_id, step, state, seen, wrong, times, at, code_version, version)
    values (${o.orgId}, ${o.tryId}, ${o.step}, ${look.state}, ${{ seen: look.seen }}::jsonb -> 'seen', ${wrong}, 1, ${o.at}, ${o.codeVersion}, ${o.version})
    on conflict (org_id, try_id, step) do update set times = s.times + 1, state = excluded.state, seen = excluded.seen, wrong = excluded.wrong, at = excluded.at, code_version = excluded.code_version, version = excluded.version
    where ${o.isQuestion} or s.state <> 'passed' or s.code_version <> excluded.code_version`
}

/** Organisations by their ids, by name; the ones that are deleted are left out. */
export const organizationsOf = (tx: Tx, ids: readonly string[], limit: number): Promise<TryOrganization[]> =>
  ids.length === 0
    ? Promise.resolve([])
    : tx.named('specs.connection_tries.organizations')<TryOrganization>`select id, slug::text as slug, name::text as name from organizations where id = any(${ids}::uuid[]) and deleted_at is null order by ${nameOrder(tx, tx.fragment`name`)}, id limit ${limit}`

/** Those of them that were not deleted. */
export async function livingOf(tx: Tx, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const rows = ids.length === 0 ? [] : await tx.named('specs.connection_tries.living')<{ id: string }>`select id from organizations where id = any(${ids}::uuid[]) and deleted_at is null`
  return new Set(rows.map((r) => r.id))
}

/** Where the person looks after the organisation. */
export async function organizationsToTryIn(tx: Tx, userId: string, limit: number): Promise<TryOrganization[]> {
  await acrossTheirOrganisations(tx, userId)
  return tx.named('specs.connection_tries.mine')<TryOrganization>`
    select o.id, o.slug::text as slug, o.name::text as name from memberships m join organizations o on o.id = m.org_id
    where m.user_id = ${userId} and ${memberMayAcross(tx, 'org.update')} and o.deleted_at is null and not o.personal order by ${nameOrder(tx, tx.fragment`o.name`)}, o.id limit ${limit}`
}

export const nameOf = async (tx: Tx, userId: string | null): Promise<string | null> => {
  if (!userId) return null
  const [row] = await tx.named('specs.connection_tries.person')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
  return row?.name ?? null
}
