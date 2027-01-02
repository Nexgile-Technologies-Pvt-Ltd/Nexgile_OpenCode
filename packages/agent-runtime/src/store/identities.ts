/** Who acts in an area, who answers for it, and which connections it may use (GTW-7). */
import { all, sqlOf, type AreaTx } from './internal.ts'

/** An agent, or a workflow whose steps call a system themselves. */
export interface IdentityKey {
  kind: 'agent' | 'workflow'
  package: string
  id: string
}

export interface IdentityRow extends IdentityKey {
  sponsor: string
  sponsorName: string
  /** Has an account and at least one role in the area now. */
  sponsorIsHere: boolean
  /** The last day, such as `2027-12-31`, in the time zone of the area. */
  until: string
  sponsorGoneAt: Date | null
  /** By the name of the package: the connection of the area whose address and secret are used. */
  connections: Record<string, string>
  changedBy: string
  changedAt: Date
}

export interface NewIdentity extends IdentityKey {
  sponsor: string
  until: string
  connections: Record<string, string>
  by: string
  at: Date
  /** When the entry was changed last that this one takes the place of, and null for none. Without it, whatever stands there is replaced. */
  seen?: Date | null
}

/** Makes an identity, or puts another one in its place with all of its connections. False: what stands there is not what was `seen`. */
export async function putIdentity(tx: AreaTx, identity: NewIdentity): Promise<boolean> {
  const { kind, package: pkg, id, seen } = identity
  if (seen) {
    // nobody else changes it from here on
    const [now] = await sqlOf(tx)<{ changedAt: Date }>`
      select changed_at as "changedAt" from identities where area_id = ${tx.area} and kind = ${kind} and package = ${pkg} and id = ${id} for update`
    if (now?.changedAt.getTime() !== seen.getTime()) return false
  }
  const rows = await sqlOf(tx)`
    insert into identities (area_id, kind, package, id, sponsor, until, changed_by, changed_at)
    values (${tx.area}, ${kind}, ${pkg}, ${id}, ${identity.sponsor}, ${identity.until}::text::date, ${identity.by}, ${identity.at})
    on conflict (area_id, kind, package, id) do update set
      sponsor = excluded.sponsor, until = excluded.until, changed_by = excluded.changed_by, changed_at = excluded.changed_at,
      sponsor_gone_at = case when identities.sponsor = excluded.sponsor then identities.sponsor_gone_at end
      where ${seen !== null}
    returning id`
  if (rows.length === 0) return false
  await sqlOf(tx)`delete from identity_connections where area_id = ${tx.area} and kind = ${kind} and package = ${pkg} and id = ${id}`
  await sqlOf(tx)`
    insert into identity_connections (area_id, kind, package, id, connection, account)
    select ${tx.area}, ${kind}, ${pkg}, ${id}, key, value from jsonb_each_text(${JSON.stringify(identity.connections)}::text::jsonb)`
  return true
}

export async function deleteIdentity(tx: AreaTx, { kind, package: pkg, id }: IdentityKey): Promise<boolean> {
  return (await sqlOf(tx)`delete from identities where area_id = ${tx.area} and kind = ${kind} and package = ${pkg} and id = ${id} returning id`).length > 0
}

export async function listIdentities(tx: AreaTx): Promise<IdentityRow[]> {
  const rows = await sqlOf(tx)<Omit<IdentityRow, 'connections'> & { connections: string }>`
    select i.kind, i.package, i.id, i.sponsor, shown_name(p) as "sponsorName",
      p.deactivated_at is null and exists (select 1 from area_roles r where r.area_id = i.area_id and r.person_id = i.sponsor) as "sponsorIsHere",
      to_char(i.until, 'YYYY-MM-DD') as until, i.sponsor_gone_at as "sponsorGoneAt", i.changed_by as "changedBy", i.changed_at as "changedAt",
      coalesce((select jsonb_object_agg(c.connection, c.account) from identity_connections c where c.area_id = i.area_id and c.kind = i.kind and c.package = i.package and c.id = i.id), '{}')::text as connections
    from identities i join people p on p.id = i.sponsor where i.area_id = ${tx.area} order by i.package, i.kind, i.id`
  return all(rows).map((row) => ({ ...row, connections: JSON.parse(row.connections) as IdentityRow['connections'] }))
}

export async function hasIdentity(tx: AreaTx, { kind, package: pkg, id }: IdentityKey): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from identities where area_id = ${tx.area} and kind = ${kind} and package = ${pkg} and id = ${id}`).length > 0
}

/** Every connection that somebody of a package may use, for the question before each call. */
export async function listAccounts(tx: AreaTx, packageName: string): Promise<Array<Omit<IdentityKey, 'package'> & { connection: string; account: string }>> {
  return all(await sqlOf(tx)<Omit<IdentityKey, 'package'> & { connection: string; account: string }>`
    select kind, id, connection, account from identity_connections where area_id = ${tx.area} and package = ${packageName} order by connection, kind, id`)
}

/** What packages call a connection of the area, beside its own name. */
export async function namesOfAccount(tx: AreaTx, account: string): Promise<string[]> {
  return (await sqlOf(tx)<{ name: string }>`select distinct connection as name from identity_connections where area_id = ${tx.area} and account = ${account} order by connection`).map(({ name }) => name)
}

/** Since when the sponsor has no access; null when they have it again. False: another program has written it already. */
export async function noteSponsorGone(tx: AreaTx, { kind, package: pkg, id }: IdentityKey, at: Date | null): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update identities set sponsor_gone_at = ${at} where area_id = ${tx.area} and kind = ${kind} and package = ${pkg} and id = ${id} and (sponsor_gone_at is null) = ${at !== null} returning id`
  return rows.length > 0
}

/** True for the first who wants to tell the operators that this last day is near. */
export async function claimEndNotice(tx: AreaTx, { kind, package: pkg, id, until }: IdentityKey & { until: string }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update identities set told_until = until where area_id = ${tx.area} and kind = ${kind} and package = ${pkg} and id = ${id} and until = ${until}::text::date and told_until is distinct from until returning id`
  return rows.length > 0
}
