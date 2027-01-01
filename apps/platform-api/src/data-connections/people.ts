/** ACR-5 (#2460): the people of an organisation as whoever looks after its databases sees them: what of each of them can say whose a row is. */
import type { OrgTx } from '@nexgile/db'
import type { DataPerson } from '@nexgile/platform-client'
import { memberMay } from '../authz/own-roles.ts'
import { factsOf } from './rows-of-person.ts'
import { json, like } from './store.ts'
import { textArray } from '../modules/directory/store.ts'

interface PersonRow extends Pick<DataPerson, 'id' | 'name' | 'email' | 'isConfirmed' | 'mayAsk' | 'fields' | 'version'> {
  /** The list is in this order. */
  key: string
}

async function views(tx: OrgTx, rows: readonly PersonRow[]): Promise<DataPerson[]> {
  const facts = await factsOf(tx, rows.map(({ id }) => id))
  return rows.map(({ key: _, ...row }) => ({ ...row, groups: (facts.get(row.id)?.groups ?? []).slice(0, 1_000) }))
}
const columns = (tx: OrgTx) => tx.fragment`
  m.user_id as id, nullif(u.display_name, '') as name, u.primary_email::text as email, (u.email_verified and u.disabled_at is null and u.primary_email is not null) as "isConfirmed", (u.disabled_at is null and ${memberMay(tx, 'data.ask')}) as "mayAsk",
  coalesce(k.fields, '{}') as fields, coalesce(k.version, 0) as version, lower(coalesce(nullif(u.display_name, ''), u.primary_email::text, '')) as key`

export async function peoplePage(tx: OrgTx, { query, after, limit }: { query?: string; after?: { key: string; id: string }; limit: number }): Promise<{ people: DataPerson[]; next: { key: string; id: string } | null }> {
  const words = (query ?? '').split(/\s+/).filter(Boolean).slice(0, 10).map(like)
  const rows = await tx.named('data.people')<PersonRow>`
    with found as (select ${columns(tx)} from memberships m join users u on u.id = m.user_id left join data_people k on k.org_id = m.org_id and k.user_id = m.user_id where m.org_id = ${tx.orgId})
    select * from found where (coalesce(name, '') || ' ' || coalesce(email, '')) ilike all (${textArray(words)}::text[]) and (${after?.id ?? null}::uuid is null or (key collate "C", id) > (${after?.key ?? ''}::text collate "C", ${after?.id ?? null}::uuid))
    order by key collate "C", id limit ${limit + 1}`
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return { people: await views(tx, page), next: rows.length > limit && last ? { key: last.key, id: last.id } : null }
}

/** Null: nobody of this organisation. */
export async function personById(tx: OrgTx, id: string): Promise<DataPerson | null> {
  const rows = await tx.named('data.person')<PersonRow>`select ${columns(tx)} from memberships m join users u on u.id = m.user_id left join data_people k on k.org_id = m.org_id and k.user_id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = ${id}`
  return (await views(tx, rows))[0] ?? null
}

/** Every field that somebody has, once, as it is written most often. */
export async function fieldNames(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('data.person_field_names')<{ name: string }>`
    select mode() within group (order by f.name) as name from data_people k cross join lateral jsonb_object_keys(k.fields) as f(name) where k.org_id = ${tx.orgId} group by lower(f.name) order by 1 limit 1000`
  return rows.map(({ name }) => name)
}

/** False: another one was faster. */
export async function putFields(tx: OrgTx, { id, fields, expectedVersion, by, at }: { id: string; fields: Record<string, string[]>; expectedVersion: number; by: string; at: Date }): Promise<boolean> {
  const rows = expectedVersion === 0
    ? await tx.named('data.person_in')`insert into data_people (org_id, user_id, fields, updated_by, updated_at) values (${tx.orgId}, ${id}, ${json(fields)}::text::jsonb, ${by}, ${at}) on conflict do nothing returning 1`
    : await tx.named('data.person_up')`update data_people set fields = ${json(fields)}::text::jsonb, version = version + 1, updated_by = ${by}, updated_at = ${at} where org_id = ${tx.orgId} and user_id = ${id} and version = ${expectedVersion} returning 1`
  return rows.length > 0
}
