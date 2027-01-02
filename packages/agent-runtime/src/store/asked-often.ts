/**
 * What people are asked to approve, and how often they say no (docs/agents/approvals.md, "A rule that asks too often"): somebody who is asked 400 times and
 * says yes 400 times does not read the next one either. Counted for each rule, and never for a person: nobody reads here who decides, or how fast.
 */
import { isLastWord } from './inbox-for.ts'
import { all, type AreaTx, partOf, sqlOf } from './internal.ts'

/** Up to this amount, so many were decided, and to so many of them somebody said no. */
export interface AmountStep {
  upTo: string
  decided: number
  no: number
}
export interface AskedRule {
  package: string
  workflow: string
  rule: string
  /** What of it is used, from the release of the newest request. */
  release: string
  asked: number
  yes: number
  no: number
  /** Of `no`: what somebody wanted instead. */
  wanted: number
  /** Nobody answered in time. */
  nobody: number
  /** Nobody had to decide any more: the run ended, or something else was asked. */
  withdrawn: number
  waiting: number
  /** For each currency, the one with the most first. Each step holds what is below it too, and no step is an amount of a case. */
  amounts: Array<{ currency: string; steps: AmountStep[] }>
}

/** So many of the newest are counted, so that an area with a hundred thousand of them gets its answer too. */
export const MOST_COUNTED = 50_000
/** What one page shows: the ones that ask most. */
export const MOST_RULES = 100

/**
 * Real work alone: no test and nobody who tries a draft, and not what takes an action back. An amount counts in the steps 1, 2, 5, 10, 20, 50 and so on, because nobody sets a limit at 48.05.
 */
export async function askedOften(tx: AreaTx, { from, to }: { from: Date; to: Date }): Promise<{ counted: number; rules: AskedRule[] }> {
  const rows = all(await sqlOf(tx)<Omit<AskedRule, 'amounts'> & { counted: number; amounts: string }>`
    with newest as materialized (
      select id, run_id, rule, state, created_at, amount::numeric as amount, currency from approvals
      where area_id = ${tx.area} and created_at >= ${from} and created_at < ${to} and role <> 'try:tester' and request_key not like 'undo:%'
      order by created_at desc limit ${MOST_COUNTED}),
      real as materialized (
        select n.*, r.package, r.workflow, r.release_id, n.state in ('given', 'used') as is_yes, n.state = 'refused' as is_no,
          case when n.amount is null or n.state not in ('given', 'used', 'refused') then null when n.amount <= 0 then 0 else
            (select min(part * power(10::numeric, floor(log(n.amount)))) from (values (1::numeric), (2), (5), (10)) parts (part) where part * power(10::numeric, floor(log(n.amount))) >= n.amount) end as up_to
        from newest n join runs r on r.area_id = ${tx.area} and r.id = n.run_id where not r.is_test),
      steps as (
        select package, workflow, rule, currency, up_to, count(*) as decided, count(*) filter (where is_no) as no
        from real where up_to is not null group by package, workflow, rule, currency, up_to),
      sums as (
        select package, workflow, rule, currency, up_to, sum(decided) over so_far as decided, sum(no) over so_far as no, sum(decided) over money as of_all
        from steps window money as (partition by package, workflow, rule, currency), so_far as (partition by package, workflow, rule, currency order by up_to)),
      amounts as (
        select package, workflow, rule, currency, max(of_all) as of_all,
          jsonb_agg(jsonb_build_object('upTo', trim_scale(up_to)::text, 'decided', decided, 'no', no) order by up_to) as steps
        from sums group by package, workflow, rule, currency),
      rules as (
        select package, workflow, rule, (array_agg(release_id order by created_at desc))[1] as release_id, count(*)::int as asked, count(*) filter (where is_yes)::int as yes, count(*) filter (where is_no)::int as no,
          count(*) filter (where state = 'over')::int as nobody, count(*) filter (where state = 'withdrawn')::int as withdrawn, count(*) filter (where state = 'open')::int as waiting,
          count(*) filter (where is_no and (select true from decisions d where d.area_id = ${tx.area} and d.approval_id = real.id and d.wanted is not null and ${isLastWord(partOf(tx))} limit 1))::int as wanted
        from real group by package, workflow, rule)
    select r.package, r.workflow, r.rule, rel.digest as release, r.asked, r.yes, r.no, r.wanted, r.nobody, r.withdrawn, r.waiting, (select count(*) from newest)::int as counted,
      coalesce((select jsonb_agg(jsonb_build_object('currency', a.currency, 'steps', a.steps) order by a.of_all desc, a.currency)
        from amounts a where a.package = r.package and a.workflow = r.workflow and a.rule = r.rule), '[]')::text as amounts
    from rules r join releases rel on rel.area_id = ${tx.area} and rel.id = r.release_id
    order by r.asked desc, r.package, r.workflow, r.rule limit ${MOST_RULES}`)
  return { counted: rows[0]?.counted ?? 0, rules: rows.map(({ counted: _counted, amounts, ...rule }) => ({ ...rule, amounts: JSON.parse(amounts) as AskedRule['amounts'] })) }
}
