/**
 * TRC-5: who keeps a knowledge file. A person's word counts before the source's (`owner_set_at`), as with the days a file
 * holds (validity/). Only a member of the organisation counts as a person: the files of somebody who left have no owner
 * until they are given to somebody else (`handover/`).
 *
 * The source names an account of its own (`owner_source_ref`); whose it is, is asked at the end of each run (look-up.ts).
 * No address is written here.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { KnowledgeFileOwner } from '@nexgile/platform-client'
import { hasAccount } from '../../modules/identity/has-account.ts'
import type { SourceOwner } from '../connectors/connector.ts'
import { ownersOn } from './switch.ts'

type Fragment = SqlFragment
/** `owner_source_ref` of an account at the source, and of the team that keeps all that names nobody. */
const PERSON = 'person:'
const TEAM = 'team'

export interface OwnerRow {
  ownerOn: boolean
  /** The member, with a name that may be missing. */
  owner: { id: string; name: string | null } | null
  ownerLabel: string | null
  ownerSetAt: Date | null
  ownerSetByName: string | null
  ownerSourceName: string | null
}

const memberOf = (tx: OrgTx, column: Fragment): Fragment => tx.fragment`(
  select jsonb_build_object('id', u.id, 'name', u.display_name) from users u join memberships m on m.user_id = u.id and m.org_id = f.org_id where u.id = ${column} and u.deleted_at is null)`

/** The columns of a file `f` that `ownerJson` shows. */
export const OWNER_COLUMNS = (tx: OrgTx): Fragment => tx.fragment`
  ${memberOf(tx, tx.fragment`f.owner_user_id`)} as owner, f.owner_label as "ownerLabel", f.owner_set_at as "ownerSetAt",
  (select u.display_name from users u where u.id = f.owner_set_by) as "ownerSetByName",
  coalesce(${memberOf(tx, tx.fragment`f.owner_source_user_id`)} ->> 'name', f.owner_source_label) as "ownerSourceName", ${ownersOn(tx.orgId)}::boolean as "ownerOn"`

/** Nobody is known to keep the file `f`: nobody was named, or somebody who is no member any more. */
export const UNOWNED = (tx: OrgTx): Fragment => tx.fragment`(f.owner_label is null and not exists (select 1 from memberships m where m.org_id = f.org_id and m.user_id = f.owner_user_id and ${hasAccount(tx, tx.fragment`m.user_id`)}))`

/** Undefined while the capability is off. */
export function ownerJson(r: OwnerRow): KnowledgeFileOwner | undefined {
  if (!r.ownerOn) return undefined
  const known = r.owner !== null || r.ownerLabel !== null
  const by = r.ownerSetAt ? ('person' as const) : known ? ('source' as const) : null
  return {
    userId: r.owner?.id ?? null,
    name: (r.owner ? r.owner.name : r.ownerLabel)?.slice(0, 200) ?? null,
    by,
    personName: by === 'person' ? (r.ownerSetByName?.slice(0, 200) ?? null) : null,
    at: by === 'person' ? r.ownerSetAt!.toISOString() : null,
    sourceName: by === 'person' ? (r.ownerSourceName?.slice(0, 200) ?? null) : null,
  }
}

/** Who keeps one file now, for a question about it. */
export async function ownerOfFile(tx: OrgTx, fileId: string): Promise<{ userId: string | null; name: string | null } | null> {
  const [row] = await tx.named('knowledge.owners.of_file')<OwnerRow>`select ${OWNER_COLUMNS(tx)} from knowledge_files f where f.id = ${fileId} and f.org_id = ${tx.orgId}`
  const owner = row && ownerJson(row)
  return owner && (owner.userId || owner.name) ? { userId: owner.userId, name: owner.name } : null
}

// ---- what a source says ----

/** What the source says counts, where no person said something else. */
const COUNTS = (tx: OrgTx): Fragment => tx.fragment`
  owner_user_id = case when f.owner_set_at is null then n.user_id else f.owner_user_id end, owner_label = case when f.owner_set_at is null then n.label else f.owner_label end`

/**
 * Whom the listing names for the file; undefined: it does not say, and the file keeps whom it has. An account that the file
 * has already stays with what was found of it. A file that names nobody (any more) waits for its place's team. Whether who
 * counts changed.
 */
export async function storeSourceOwner(tx: OrgTx, fileId: string, owner: SourceOwner | null | undefined): Promise<boolean> {
  if (owner === undefined || !ownersOn(tx.orgId)) return false
  const ref = owner?.ref ? `${PERSON}${owner.ref}` : null
  const name = owner?.name ?? null
  const [row] = await tx.named('knowledge.owners.source')<{ changed: boolean }>`
    with before as (
      select id, owner_user_id, owner_label, owner_source_ref as ref from knowledge_files
      where id = ${fileId} and org_id = ${tx.orgId}
        and case when ${ref}::text is not null then owner_source_ref is distinct from ${ref}::text
          when ${name}::text is not null then owner_source_ref is not null or owner_source_label is distinct from ${name}::text
          else owner_source_ref is distinct from ${TEAM} and (owner_source_ref is not null or owner_source_label is not null) end
      for no key update
    ), n as (select null::uuid as user_id, ${name}::text as label)
    update knowledge_files f set owner_source_ref = ${ref}::text, owner_source_user_id = n.user_id, owner_source_label = n.label, owner_source_at = null, ${COUNTS(tx)}
    from before b, n where f.id = b.id and f.org_id = ${tx.orgId}
    returning (f.owner_user_id is distinct from b.owner_user_id or f.owner_label is distinct from b.owner_label) as changed`
  return row?.changed === true
}

/**
 * The accounts the source's files name that nobody was found for: those never asked about first, then those that were asked
 * about before `again`. A member who was found is asked about again only before `known`: they may have another address there now.
 */
export async function peopleToLookUp(tx: OrgTx, sourceId: string, at: { again: Date; known: Date }, limit: number): Promise<string[]> {
  const rows = await tx.named('knowledge.owners.to_look_up')<{ ref: string }>`
    select substr(f.owner_source_ref, ${PERSON.length + 1}) as ref from knowledge_files f
    where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.status <> 'deleted' and starts_with(f.owner_source_ref, ${PERSON})
      and (f.owner_source_at is null or f.owner_source_at < case when exists (select 1 from memberships m where m.org_id = f.org_id and m.user_id = f.owner_source_user_id) then ${at.known}::timestamptz else ${at.again}::timestamptz end)
    group by f.owner_source_ref order by min(coalesce(f.owner_source_at, '-infinity'::timestamptz)), f.owner_source_ref limit ${limit}`
  return rows.map((r) => r.ref)
}

/**
 * What was found of an account at the source: the member with its address, or else its name. The address is compared with the
 * members' confirmed ones and goes no further. How many files have another owner now.
 */
export async function storePerson(tx: OrgTx, sourceId: string, ref: string, found: { name: string | null; address: string | null } | null, at: Date): Promise<number> {
  const [member] = found?.address
    ? await tx.named('knowledge.owners.member')<{ id: string }>`
        select u.id from users u join memberships m on m.user_id = u.id and m.org_id = ${tx.orgId}
        where u.id in (select people_with_address(array[${found.address}::citext])) and u.email_verified and u.deleted_at is null and u.disabled_at is null`
    : []
  return storeFound(tx, tx.fragment`f.source_id = ${sourceId} and f.owner_source_ref = ${`${PERSON}${ref}`}`, { ref: `${PERSON}${ref}`, userId: member?.id ?? null, label: member ? null : (found?.name ?? null) }, at)
}

/** Whether the source is asked for its team: a file has nobody yet, or the team it has was asked for before `again`. */
export async function teamIsDue(tx: OrgTx, sourceId: string, again: Date): Promise<boolean> {
  const rows = await tx.named('knowledge.owners.team_due')`
    select 1 from knowledge_files f where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.status <> 'deleted'
      and ((f.owner_source_ref is null and f.owner_source_label is null) or (f.owner_source_ref = ${TEAM} and f.owner_source_at < ${again})) limit 1`
  return rows.length > 0
}

/** The team that keeps every file of the source that names no owner of its own; null: there is none (any more). */
export async function storeTeam(tx: OrgTx, sourceId: string, name: string | null, at: Date): Promise<number> {
  const ours = tx.fragment`f.source_id = ${sourceId} and (f.owner_source_ref = ${TEAM} or (${name}::text is not null and f.owner_source_ref is null and f.owner_source_label is null))`
  return storeFound(tx, ours, { ref: name === null ? null : TEAM, userId: null, label: name }, at)
}

async function storeFound(tx: OrgTx, files: Fragment, to: { ref: string | null; userId: string | null; label: string | null }, at: Date): Promise<number> {
  const rows = await tx.named('knowledge.owners.found')<{ n: number }>`
    with n as (select ${to.userId}::uuid as user_id, ${to.label}::text as label),
    before as (select f.id, f.owner_user_id, f.owner_label from knowledge_files f where f.org_id = ${tx.orgId} and f.status <> 'deleted' and ${files} order by f.id for no key update),
    changed as (
      update knowledge_files f set owner_source_ref = ${to.ref}::text, owner_source_user_id = n.user_id, owner_source_label = n.label, owner_source_at = ${at}, ${COUNTS(tx)}
      from before b, n where f.id = b.id and f.org_id = ${tx.orgId}
      returning (f.owner_user_id is distinct from b.owner_user_id or f.owner_label is distinct from b.owner_label) as other
    )
    select count(*) filter (where other)::int as n from changed`
  return rows[0]?.n ?? 0
}

/** No column names the owners any more, or another one: whom it named goes, and the next run asks again. */
export async function forgetSourceOwners(tx: OrgTx, connectionId: string): Promise<void> {
  await tx.named('knowledge.owners.forget')`
    update knowledge_files f set owner_source_ref = null, owner_source_user_id = null, owner_source_label = null, owner_source_at = null, ${COUNTS(tx)}
    from knowledge_sources s, (select null::uuid as user_id, null::text as label) n
    where s.id = f.source_id and s.org_id = f.org_id and s.connection_id = ${connectionId} and f.org_id = ${tx.orgId} and (f.owner_source_ref is not null or f.owner_source_label is not null)`
}
