/**
 * Counting the audit log ahead (SEE-6). The job `audit.count` adds the days that are over to `audit_day_counts`, so that the overview of a year
 * does not read millions of rows, and notes for each person when they changed something or were refused, and from which country they were at work.
 *
 * It goes along the hash chain of an organisation, in its order, and stops before the first event of today. `audit_counted.seq` says how far it came, and moves in
 * the transaction that writes the counts. So every event is either counted or behind that place, and whoever reads both in one statement misses nothing and
 * counts nothing twice (numbers.ts). An event of yesterday that is sealed after one of today waits behind the place until tomorrow.
 *
 * The retention takes the oldest events away. Right before, `keepCountsFrom` drops the counts of those days and says from which day on they are whole: older ones
 * are read from the log itself, of which only the part of one day is left by then.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { actionsOfKind } from '../kinds.ts'
import { countryOf } from './countries.ts'

/** Events that one transaction counts. */
export const COUNT_BATCH_ROWS = 20_000
/** What a person changes, for "changes in the night". */
export const CHANGE_ACTIONS: readonly string[] = (['changed', 'released', 'rights'] as const).flatMap((kind) => actionsOfKind(kind).actions)

const today = (now: Date): Date => new Date(Math.floor(now.getTime() / 86_400_000) * 86_400_000)

/**
 * How far the counts reached a moment ago. For whoever reads counts and log in one statement: PostgreSQL then knows that few events are left, and does not go
 * through all of them. The statement asks for the place itself too, because it can have moved on.
 */
export async function countedUpTo(tx: OrgTx): Promise<string> {
  const [place] = await tx.named('audit.counted_up_to')<{ seq: string }>`select seq::text as seq from audit_counted where org_id = ${tx.orgId}`
  return place?.seq ?? '0'
}

interface Seen {
  person: string
  address: string
  first: Date
  last: Date
}
export interface PersonCountry {
  person: string
  country: string
  first: Date
  last: Date
}

/** From which countries people were at work: addresses that nobody can place are left out. */
export function countriesOf(seen: readonly Seen[]): PersonCountry[] {
  const found = new Map<string, PersonCountry>()
  for (const { person, address, first, last } of seen) {
    const country = countryOf(address)
    if (country === null) continue
    const key = `${person} ${country}`
    const known = found.get(key)
    if (!known) found.set(key, { person, country, first, last })
    else {
      if (first < known.first) known.first = first
      if (last > known.last) known.last = last
    }
  }
  return [...found.values()]
}

/** The next events of an organisation. False: all that were there before today are counted. */
export async function countBatch(db: Db, orgId: string, now: Date, limit = COUNT_BATCH_ROWS): Promise<boolean> {
  return db.system('audit.count', async (tx) => {
    await tx.named('audit.count_begin')`insert into audit_counted (org_id) select id from organizations where id = ${orgId} on conflict (org_id) do nothing`
    const [place] = await tx.named('audit.count_lock')<{ seq: string }>`select seq::text as seq from audit_counted where org_id = ${orgId} for update skip locked`
    if (!place) return false
    const [until] = await tx.named('audit.count_until')<{ last: string | null; rows: number; stopped: boolean }>`
      with next as materialized (
        select seq, occurred_at from audit_events where chain_id = ${orgId} and seq is not null and seq > ${place.seq}::bigint order by seq limit ${limit}
      ), first_of_today as (select min(seq) as seq from next where occurred_at >= ${today(now)})
      select (select max(n.seq) from next n, first_of_today t where t.seq is null or n.seq < t.seq)::text as last,
        (select count(*)::int from next) as rows, (select seq is not null from first_of_today) as stopped`
    const last = until?.last ?? place.seq
    if (last !== place.seq) {
      await tx.named('audit.count_days')`
        with batch as materialized (
          select (occurred_at at time zone 'UTC')::date as day, actor_type, left(coalesce(actor_id, ''), 200) as actor_id, action, coalesce(target_type, '') as target_type, outcome, count(*)::int as events
          from audit_events where chain_id = ${orgId} and seq is not null and seq > ${place.seq}::bigint and seq <= ${last}::bigint group by 1, 2, 3, 4, 5, 6
        ), days as (
          insert into audit_day_counts (org_id, day, actor_type, action, target_type, outcome, events)
          select ${orgId}, day, actor_type, action, target_type, outcome, sum(events)::int from batch group by 2, 3, 4, 5, 6
        ), months as (
          insert into audit_month_actors (org_id, month, actor_type, actor_id, action, target_type, outcome)
          select distinct ${orgId}::uuid, date_trunc('month', day)::date, actor_type, actor_id, action, target_type, outcome from batch where actor_id <> '' on conflict do nothing
        )
        insert into audit_day_actors (org_id, day, actor_type, actor_id, action, target_type, outcome, events)
        select ${orgId}, day, actor_type, actor_id, action, target_type, outcome, events from batch where actor_id <> ''`
      await tx.named('audit.count_quarters')`
        insert into audit_person_quarters (org_id, at, person_id, changes, refusals)
        select ${orgId}, date_bin('15 minutes', occurred_at, 'epoch'), actor_id,
          (count(*) filter (where action = any(${`{${CHANGE_ACTIONS.join(',')}}`}::text[]) and outcome = 'success'))::int, (count(*) filter (where outcome = 'denied'))::int
        from audit_events
        where chain_id = ${orgId} and seq is not null and seq > ${place.seq}::bigint and seq <= ${last}::bigint and actor_type = 'user' and actor_id is not null
          and (outcome = 'denied' or outcome = 'success' and action = any(${`{${CHANGE_ACTIONS.join(',')}}`}::text[]))
        group by 2, 3`
      const seen = await tx.named('audit.count_addresses')<Seen>`
        select actor_id as person, host(ip) as address, min(occurred_at) as first, max(occurred_at) as last from audit_events
        where chain_id = ${orgId} and seq is not null and seq > ${place.seq}::bigint and seq <= ${last}::bigint and actor_type = 'user' and actor_id is not null and ip is not null
        group by 1, 2`
      const countries = countriesOf(seen)
      if (countries.length > 0) {
        await tx.named('audit.count_countries')`
          insert into audit_person_countries (org_id, person_id, country, first_at, last_at)
          select ${orgId}, person, country, first, last from jsonb_to_recordset((${{ rows: countries }}::jsonb)->'rows') as r(person text, country text, first timestamptz, last timestamptz)
          on conflict (org_id, person_id, country) do update
          set first_at = least(audit_person_countries.first_at, excluded.first_at), last_at = greatest(audit_person_countries.last_at, excluded.last_at)`
      }
    }
    const isMore = until !== undefined && until.rows === limit && !until.stopped
    await tx.named('audit.count_place')`update audit_counted set seq = ${last}::bigint, counted_at = case when ${isMore} then counted_at else ${now}::timestamptz end where org_id = ${orgId}`
    return isMore
  }, { name: 'audit.count' })
}

/** Organisations with events that are not counted yet and were not looked at today. */
async function organisationsToCount(db: Db, now: Date): Promise<string[]> {
  const rows = await db.system('audit.count', (tx) => tx.named('audit.count_due')<{ id: string }>`
    select o.id::text as id from audit_chain_heads h join organizations o on o.id = h.chain_id left join audit_counted c on c.org_id = o.id
    where h.seq > coalesce(c.seq, 0) and (c.org_id is null or c.counted_at < ${today(now)}) order by c.counted_at nulls first limit 1000`, { name: 'audit.count_due' })
  return rows.map(({ id }) => id)
}

/** Counts until nothing is left or the time is over. How many organisations it looked at. */
export async function countAll(db: Db, now: Date, budgetMs = 20_000): Promise<number> {
  const until = performance.now() + budgetMs
  let looked = 0
  for (const orgId of await organisationsToCount(db, now)) {
    while (await countBatch(db, orgId, now)) if (performance.now() > until) return looked
    looked++
    if (performance.now() > until) break
  }
  return looked
}

/**
 * In the transaction in which the retention begins to take away what is older than `cutoff`: from now on, the counts of the days up to that one are not whole.
 * What nobody can find in the log any more goes with it.
 */
export async function keepCountsFrom(tx: Tx, orgId: string, cutoff: Date): Promise<void> {
  const from = new Date(today(cutoff).getTime() + 86_400_000)
  await tx.named('audit.keep_counts')`update audit_counted set kept_from = greatest(kept_from, ${from.toISOString().slice(0, 10)}::date) where org_id = ${orgId}`
  await tx.named('audit.keep_days')`delete from audit_day_counts where org_id = ${orgId} and day < ${from.toISOString().slice(0, 10)}::date`
  await tx.named('audit.keep_day_actors')`delete from audit_day_actors where org_id = ${orgId} and day < ${from.toISOString().slice(0, 10)}::date`
  await tx.named('audit.keep_months')`delete from audit_month_actors where org_id = ${orgId} and month < date_trunc('month', ${from.toISOString().slice(0, 10)}::date)`
  await tx.named('audit.keep_quarters')`delete from audit_person_quarters where org_id = ${orgId} and at < ${cutoff}`
  await tx.named('audit.keep_countries')`delete from audit_person_countries where org_id = ${orgId} and last_at < ${cutoff}`
  await tx.named('audit.keep_looks')`delete from audit_looks_seen where org_id = ${orgId} and at < ${cutoff}`
  await tx.named('audit.keep_readers')`delete from audit_readers where org_id = ${orgId} and last_at < ${cutoff}`
}
