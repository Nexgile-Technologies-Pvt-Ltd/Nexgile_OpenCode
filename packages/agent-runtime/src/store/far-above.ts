/**
 * Whether a request is far above the ones before it (docs/agents/approvals.md, "Far above the ones before"). Two hundred times people said yes to
 * a refund of 40 EUR, and the next one is 12,000 EUR: whoever has pressed Yes two hundred times does not see that by themselves.
 */
import { all, type AreaTx, sqlOf } from './internal.ts'

/** `currency`: it is the first one in its currency. */
export type FarAboveWhat = 'amount' | 'currency' | 'people' | 'records'
export interface FarAbove {
  what: FarAboveWhat
  /** How many like it got their yes before. */
  before: number
  /** The highest of them, and the one in the middle: half of them were not above it. Of a currency: the one or the ones that they were in, with null for `half`. */
  highest: string
  half: string | null
  /** When the first of them was asked. */
  since: string
}

/** Fewer say nothing about what is usual. */
export const LEAST_BEFORE = 10
/** So many of the newest, of so many days: what was usual two years ago is no measure. */
const MOST_BEFORE = 1000
const DAYS_BEFORE = 90

export interface ToCompare {
  runId: string
  rule: string
  role: string
  effect: string
  amount: { value: string; currency: string } | null
  people: number | null
  records: number | null
  at: Date
}

/**
 * Like it is what the same rule asked the same role for, in the same workflow, and what got its yes: a role never learns here what others are asked
 * for. A test is compared with tests. It stands out when it is above every one of them, and by half or ten times what is in the middle: the next one
 * that is a little higher than all before comes again and again, and a note that stands there every week is read by nobody.
 */
export async function farAbove(tx: AreaTx, { runId, rule, role, effect, amount, people, records, at }: ToCompare): Promise<FarAbove[]> {
  if (amount === null && people === null && records === null) return []
  return all(await sqlOf(tx)<FarAbove>`
    with this as materialized (select package, workflow, is_test from runs where area_id = ${tx.area} and id = ${runId}),
      newest as materialized (
        select run_id, effect, amount, currency, people, records, created_at from approvals
        where area_id = ${tx.area} and rule = ${rule} and role = ${role} and state in ('given', 'used') and created_at > ${at}::timestamptz - make_interval(days => ${DAYS_BEFORE})
        order by created_at desc limit ${MOST_BEFORE}),
      before as materialized (
        select b.* from newest b cross join this
        where b.effect = ${effect} and (select r.package = this.package and r.workflow = this.workflow and r.is_test = this.is_test from runs r where r.area_id = ${tx.area} and r.id = b.run_id)),
      sizes as (
        select 'amount' as what, amount::numeric as size, created_at from before where currency = ${amount?.currency ?? null}
        union all select 'people', people, created_at from before where people is not null
        union all select 'records', records, created_at from before where records is not null)
    select what, count(*)::int as before, max(size)::text as highest, (percentile_disc(0.5) within group (order by size))::text as half,
      to_char(min(created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as since
    from sizes join (values ('amount', ${amount?.value ?? null}::text::numeric), ('people', ${people}::int::numeric), ('records', ${records}::int::numeric)) mine (of, now) on of = what and now is not null
    group by what, now having count(*) >= ${LEAST_BEFORE} and now > max(size) and (now >= 1.5 * max(size) or now >= 10 * nullif(percentile_disc(0.5) within group (order by size), 0))
    union all
    select 'currency', count(*)::int, string_agg(distinct currency, ', ' order by currency), null, to_char(min(created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    from before where currency is not null and ${amount?.currency ?? null}::text is not null
    having count(*) >= ${LEAST_BEFORE} and count(*) filter (where currency = ${amount?.currency ?? null}) = 0
    order by what`)
}
