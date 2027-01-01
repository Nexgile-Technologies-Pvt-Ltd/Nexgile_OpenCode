/**
 * What agents of other platforms may ask here, and who of them (OPN-4): the switch of the area, one row for each workflow and each agent about which
 * somebody has said something, the programs that may ask it, and what was refused.
 */
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { byLetters } from './order.ts'

export interface Served {
  isOn: boolean
  /** Counts the changes. 0: nobody has said anything yet. */
  version: number
  changedAt: Date | null
  changedBy: string | null
}

/** Whether the area is asked at all. */
export async function getServed(tx: AreaTx): Promise<Served> {
  return one(await sqlOf(tx)<Served>`select is_on as "isOn", version, changed_at as "changedAt", changed_by as "changedBy" from a2a_served where area_id = ${tx.area}`) ?? { isOn: false, version: 0, changedAt: null, changedBy: null }
}

/** `seen`: the version that the person has before them. False: there is a newer one. */
export async function setServed(tx: AreaTx, { isOn, seen, by, at }: { isOn: boolean; seen: number; by: string; at: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  const rows = seen === 0
    ? await sql`insert into a2a_served (area_id, is_on, changed_at, changed_by) values (${tx.area}, ${isOn}, ${at}, ${by}) on conflict do nothing returning version`
    : await sql`update a2a_served set is_on = ${isOn}, version = version + 1, changed_at = ${at}, changed_by = ${by} where area_id = ${tx.area} and version = ${seen} returning version`
  return rows.length > 0
}

export type OfferKind = 'workflow' | 'agent'

export interface OfferRow {
  /** The last part of its address. It stays the same for ever. */
  address: string
  kind: OfferKind
  package: string
  /** The id of the workflow or of the agent in the package. */
  name: string
  isOn: boolean
  version: number
  changedAt: Date
  changedBy: string
}

const columns = (tx: AreaTx) => partOf(tx)`o.address, o.kind, o.package, o.name, o.is_on as "isOn", o.version, o.changed_at as "changedAt", o.changed_by as "changedBy"`

export async function listOffers(tx: AreaTx): Promise<OfferRow[]> {
  return all(await sqlOf(tx)<OfferRow>`select ${columns(tx)} from a2a_offers o where o.area_id = ${tx.area} order by o.address`)
}

/** `hold`: nobody else changes it to the end of the transaction. */
export async function getOffer(tx: AreaTx, by: { address: string } | Pick<OfferRow, 'kind' | 'package' | 'name'>, { hold = false }: { hold?: boolean } = {}): Promise<OfferRow | null> {
  const part = partOf(tx)
  return one(await sqlOf(tx)<OfferRow>`
    select ${columns(tx)} from a2a_offers o where o.area_id = ${tx.area}
      and ${'address' in by ? part`o.address = ${by.address}` : part`o.kind = ${by.kind} and o.package = ${by.package} and o.name = ${by.name}`} ${hold ? part`for no key update` : part``}`)
}

/** One that others can reach now: it is on, and so is the area. */
export async function getOpenOffer(tx: AreaTx, address: string): Promise<OfferRow | null> {
  return one(await sqlOf(tx)<OfferRow>`select ${columns(tx)} from a2a_offers o join a2a_served s on s.area_id = o.area_id and s.is_on where o.area_id = ${tx.area} and o.address = ${address} and o.is_on`)
}

/** One after the other makes a new row, so that two never get the same address. */
export async function lockOffers(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`a2a offers ${tx.area}`}, 0))`
}

export async function addOffer(tx: AreaTx, row: Pick<OfferRow, 'address' | 'kind' | 'package' | 'name' | 'isOn'> & { by: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into a2a_offers (area_id, address, kind, package, name, is_on, changed_at, changed_by)
    values (${tx.area}, ${row.address}, ${row.kind}, ${row.package}, ${row.name}, ${row.isOn}, ${row.at}, ${row.by})`
}

export async function changeOffer(tx: AreaTx, address: string, { isOn, by, at }: { isOn: boolean; by: string; at: Date }): Promise<void> {
  await sqlOf(tx)`update a2a_offers set is_on = ${isOn}, version = version + 1, changed_at = ${at}, changed_by = ${by} where area_id = ${tx.area} and address = ${address}`
}

/** Who may ask it from now on, in place of those of before. */
export async function setOfferCallers(tx: AreaTx, address: string, keys: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from a2a_offer_callers where area_id = ${tx.area} and address = ${address}`
  await sql`
    insert into a2a_offer_callers (area_id, address, access_key)
    select ${tx.area}, ${address}, id from access_keys where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)))`
}

export interface OfferCaller {
  address: string
  key: string
  name: string
  /** The name that the sign-in service of the company has for this program. Null: it comes with a key of ours. */
  clientId: string | null
  /** The key was revoked, or its time is over. */
  hasEnded: boolean
}

/** Who may ask which of them, in the order of the names. */
export async function listOfferCallers(tx: AreaTx, now: Date): Promise<OfferCaller[]> {
  return all(await sqlOf(tx)<OfferCaller>`
    select c.address, k.id as key, k.name, k.client_id as "clientId", (k.revoked_at is not null or k.ends_at <= ${now}) as "hasEnded"
    from a2a_offer_callers c join access_keys k on k.area_id = c.area_id and k.id = c.access_key where c.area_id = ${tx.area} order by c.address, ${byLetters(tx, partOf(tx)`k.name`)}, k.id`)
}

export async function mayAskOffer(tx: AreaTx, address: string, key: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from a2a_offer_callers where area_id = ${tx.area} and address = ${address} and access_key = ${key}`).length > 0
}

/** The addresses that this key may ask, of those that are on. */
export async function listOffersFor(tx: AreaTx, key: string): Promise<OfferRow[]> {
  return all(await sqlOf(tx)<OfferRow>`
    select ${columns(tx)} from a2a_offers o join a2a_served s on s.area_id = o.area_id and s.is_on join a2a_offer_callers c on c.area_id = o.area_id and c.address = o.address and c.access_key = ${key}
    where o.area_id = ${tx.area} and o.is_on order by o.address`)
}

/** Everybody who can be named: the keys that may start runs or only ask, while they hold. */
export async function listPossibleCallers(tx: AreaTx, now: Date): Promise<Array<{ key: string; name: string; role: string; clientId: string | null; endsAt: Date; lastUsedAt: Date | null }>> {
  return all(await sqlOf(tx)<{ key: string; name: string; role: string; clientId: string | null; endsAt: Date; lastUsedAt: Date | null }>`
    select id as key, name, role, client_id as "clientId", ends_at as "endsAt", last_used_at as "lastUsedAt" from access_keys
    where area_id = ${tx.area} and role in ('caller', 'operator', 'builder') and revoked_at is null and ends_at > ${now} order by ${byLetters(tx, partOf(tx)`name`)}, id limit 1000`)
}

export interface Refusal {
  address: string
  /** Null: nobody that we know. */
  key: string | null
  name: string | null
  code: string
  /** A sentence of ours, never a word of what came. */
  message: string
  count: number
  firstAt: Date
  lastAt: Date
}

/** Counts them, in one row for each caller and each reason. */
export async function noteRefusal(tx: AreaTx, { address, key, code, message, count = 1, at }: Pick<Refusal, 'address' | 'key' | 'code' | 'message'> & { count?: number; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into a2a_refusals as r (area_id, address, access_key, code, message, count, first_at, last_at) values (${tx.area}, ${address}, ${key ?? ''}, ${code}, ${message}, ${count}, ${at}, ${at})
    on conflict (area_id, address, access_key, code) do update set message = excluded.message, last_at = excluded.last_at, count = case when r.last_at < excluded.last_at - interval '30 days' then excluded.count else r.count + excluded.count end,
      first_at = case when r.last_at < excluded.last_at - interval '30 days' then excluded.first_at else r.first_at end`
}

/** The newest ones of each address. */
export async function listRefusals(tx: AreaTx, { since, limit }: { since: Date; limit: number }): Promise<Refusal[]> {
  return all(await sqlOf(tx)<Refusal & { place: number }>`
    select address, key, name, code, message, count, "firstAt", "lastAt", place from (
      select r.address, nullif(r.access_key, '') as key, k.name, r.code, r.message, r.count, r.first_at as "firstAt", r.last_at as "lastAt", row_number() over (partition by r.address order by r.last_at desc, r.code) as place
      from a2a_refusals r left join access_keys k on k.area_id = r.area_id and k.id = r.access_key where r.area_id = ${tx.area} and r.last_at > ${since}
    ) one where place <= ${limit} order by address, place`).map(({ place: _, ...row }) => row)
}

export async function deleteOldRefusals(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from a2a_refusals where area_id = ${tx.area} and last_at < ${before} returning code`).length
}
