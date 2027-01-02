import { describe, expect, test } from 'bun:test'
import { parseExpression } from '@nexgile/agent-spec/expr'
import type { ColumnKind } from '../../from-sql/describe.ts'
import { withWhere } from '../formula.ts'
import { Notes } from '../scope.ts'
import { Formula } from '../sql/formula.ts'
import { HOLE, readSql, type SqlOptions } from '../sql/parse.ts'
import { write, yes } from '../tree.ts'
import { Untold } from '../why.ts'

const KINDS: Record<string, ColumnKind> = { total: 'decimal', net: 'decimal', items: 'integer', state: 'text', flag: 'boolean', paid_on: 'date', sent_on: 'date', at: 'moment', seen: 'moment' }
/** The formula of the map, the condition after "where", and the notes after it. */
function say(text: string, { filled = [], ...options }: SqlOptions & { filled?: string[] } = {}): string {
  const notes = new Notes()
  const names = { find: (name: readonly string[]) => ({ is: 'column' as const, column: { table: 'orders', field: name.at(-1)! } }) }
  try {
    const whole = new Formula('orders', names, { kindOf: ({ field }) => KINDS[field], isKnown: () => true, isLearned: () => false, canBeMissing: ({ field }) => !filled.includes(field), learn: () => undefined }, notes).outside(readSql(text, options), yes(true))
    const { formula, where } = withWhere(whole)
    for (const part of [write(formula), ...(where ? [write(where)] : [])]) expect([part, parseExpression(part, { inRows: true }).ok]).toEqual([part, true])
    return `${write(formula)}${where ? ` where ${write(where)}` : ''}${notes.all.map(({ code, name }) => ` [${code}${name ? ` ${name}` : ''}]`).join('')}`
  } catch (error) {
    if (!(error instanceof Untold)) throw error
    return `no: ${error.message}`
  }
}
const each = (cases: Record<string, string>, options?: Parameters<typeof say>[1]) => { expect(Object.fromEntries(Object.keys(cases).map((text) => [text, say(text, options)]))).toEqual(cases) }

describe('a formula in SQL', () => {
  test('with one function', () => {
    each({
      'SUM(total)': 'sum(total)',
      'sum(orders.total)': 'sum(total)',
      'sum("total")': 'sum(total)',
      'avg(total)': 'average(total)',
      'min(total)': 'min(total)',
      'max(items)': 'max(items)',
      'count(*)': 'count()',
      'count(1)': 'count()',
      'count(total)': 'count() where not is_missing(total)',
      'count(distinct state)': 'count_different(state) [blank_text state]',
      'sum(1)': 'count()',
      'sum(0)': '0',
      'sum(-total)': '-sum(total)',
      'sum(total::numeric(10, 2))': 'no: changes_values: numeric(10,2)',
      'sum(cast(total as double precision))': 'sum(total)',
      'sum(total) -- with a remark': 'sum(total)',
      'sum(/* net */ total);': 'sum(total)',
    })
  })
  test('with several functions', () => {
    each({
      'sum(total) / count(*)': 'sum(total) / count()',
      'sum(total) / nullif(count(*), 0)': 'sum(total) / count()',
      'coalesce(sum(total) / nullif(count(*), 0), 0)': 'sum(total) / count() [zero_instead]',
      'coalesce(sum(total), 0)': 'sum(total)',
      'coalesce(avg(total), 0)': 'average(total) [zero_instead]',
      'coalesce(max(total), 0)': 'max(total) [empty_is_zero]',
      '100.0 * (sum(total) - sum(net)) / sum(total)': '100 * (sum(total) - sum(net)) / sum(total)',
      'sum(total) - (sum(net) - 5)': 'sum(total) - (sum(net) - 5)',
      '-sum(total) * 2': '-sum(total) * 2',
      'round(sum(total), 2)': 'sum(total) [rounded 2 places]',
      'count(distinct state) / count(*)': 'count_different(state) / count() [whole_division] [blank_text state]',
      'count(*) * 1.0 / count(*)': 'count() / count()',
      'sum(items) / sum(case when flag then 1 else 0 end)': 'sum(items) / count(flag) [whole_division]',
      'sum(total) * 1e3': 'sum(total) * 1000',
      'sum(total) * .5': 'sum(total) * 0.5',
    })
  })
  test('its conditions stand once behind "where" when all functions have them', () => {
    each({
      "sum(case when state = 'paid' then total end)": 'sum(total) where state == "paid"',
      "sum(case when state = 'paid' then total else 0 end)": 'sum(total) where state == "paid"',
      "sum(total) filter (where state = 'paid') / count(*) filter (where state = 'paid')": 'sum(total) / count() where state == "paid"',
      "sum(case when state = 'paid' and flag then total end) / sum(case when state = 'paid' then total end)": 'sum(total, flag) / sum(total) where state == "paid"',
      "count(case when state = 'paid' then 1 end) / count(*)": 'count(state == "paid") / count() [whole_division]',
      'count(distinct case when flag then state end)': 'count_different(state) where flag [blank_text state]',
      'sum(case when flag then 1 when items > 3 then 2 else -1 end)': 'count(flag) + 2 * count(not flag and items > 3) - count(not flag and not (items > 3))',
      'sum(iff(flag, total, 0))': 'sum(total) where flag',
      'avg(case when flag then total else 0 end)': 'sum(total, flag) / count(not is_missing(total) or not flag)',
      'avg(coalesce(total, 0))': 'sum(total) / count()',
      'sum(total - coalesce(net, 0))': 'sum(total) - sum(net, not is_missing(total))',
      'sum(total + coalesce(net, 0) * items)': 'sum(total, not is_missing(items)) + sum(net * items, not is_missing(total))',
      'sum(total * case when flag then 1 else 0 end)': 'sum(total) where flag',
    })
  })
  test('a condition about an empty column says for itself that it is empty', () => {
    each({
      "count(*) filter (where state <> 'paid')": 'count() where state != "paid" and not is_missing(state) [blank_text state]',
      "count(*) filter (where not state = 'paid')": 'count() where state != "paid" and not is_missing(state) [blank_text state]',
      "count(*) filter (where state is distinct from 'paid')": 'count() where state != "paid" [blank_text state]',
      'count(*) filter (where total is not distinct from net)': 'count() where total == net or (is_missing(total) and is_missing(net))',
      "count(*) filter (where state not in ('paid', 'sent'))": 'count() where not one_of(state, "paid", "sent") and not is_missing(state) [blank_text state]',
      "count(*) filter (where state not in ('paid', null))": '0',
      "count(*) filter (where state in ('paid', null))": 'count() where state == "paid"',
      'count(*) filter (where not flag)': 'count() where not flag and not is_missing(flag)',
      'count(*) filter (where flag is not true)': 'count() where not flag',
      'count(*) filter (where flag is false)': 'count() where not flag and not is_missing(flag)',
      'count(*) filter (where (items > 3) is not true)': 'count() where not (items > 3)',
      'count(*) filter (where not items > 3)': 'count() where items <= 3',
      'count(*) filter (where items <> 3)': 'count() where items != 3 and not is_missing(items)',
      "count(*) filter (where state is null or state <> 'paid')": 'count() where is_missing(state) or state != "paid" [blank_text state]',
      "count(*) filter (where coalesce(state, 'paid') = 'paid')": 'count() where state == "paid" or is_missing(state) [blank_text state]',
      'count(*) filter (where coalesce(items, 0) > 3)': 'count() where items > 3',
      'count(*) filter (where coalesce(items, 9) > 3)': 'count() where items > 3 or is_missing(items)',
      'count(*) filter (where items = null)': '0',
      'count(*) filter (where total > net)': 'count() where total > net',
      'count(*) filter (where total <> net)': 'count() where total != net and not is_missing(total) and not is_missing(net)',
    })
    // the source says that it is always filled
    each({ "count(*) filter (where state <> 'paid')": 'count() where state != "paid"', 'count(total)': 'count()', 'avg(case when flag then total else 0 end)': 'sum(total, flag) / count()' }, { filled: ['state', 'total'] })
  })
  test('texts and days', () => {
    each({
      "count(*) filter (where state like 'pa%')": 'count() where starts_with(state, "pa")',
      "count(*) filter (where state like '%ai%')": 'count() where contains(state, "ai")',
      "count(*) filter (where state like '%id')": 'no: function: like with an ending',
      "count(*) filter (where state like 'p_id')": 'no: function: like with _ or with several %',
      "count(*) filter (where state ilike 'pa%')": 'no: any_case',
      "count(*) filter (where lower(state) = 'paid')": 'no: any_case',
      [`count(*) filter (where state = 'O''Brien "x" \\')`]: 'count() where state == "O\'Brien \\"x\\" \\\\"',
      "count(*) filter (where state = '')": "no: changes_values: an empty text is no value here",
      "count(*) filter (where paid_on >= '2026-01-01')": 'count() where paid_on >= 2026-01-01',
      "count(*) filter (where paid_on >= date '2026-01-01')": 'count() where paid_on >= 2026-01-01',
      "count(*) filter (where at >= '2026-01-01' and at < '2027-01-01')": 'count() where at >= 2026-01-01 and at < 2027-01-01',
      "count(*) filter (where at <= '2026-12-31')": 'count() where at < 2026-12-31 [from_midnight at]',
      "count(*) filter (where at > '2026-12-31')": 'count() where at >= 2026-12-31 [from_midnight at]',
      "count(*) filter (where at >= '2026-01-01 08:00:00')": 'no: time_of_day',
      "count(*) filter (where cast(at as date) <= '2026-12-31')": 'count() where at <= 2026-12-31',
      "count(*) filter (where date_trunc('month', at) = '2026-02-01')": 'count() where at >= 2026-02-01 and at < 2026-03-01',
      "count(*) filter (where date_trunc('month', at) = '2026-02-02')": '0',
      "count(*) filter (where date_trunc('year', paid_on) > '2026-01-01')": 'count() where paid_on >= 2027-01-01',
      'count(*) filter (where year(paid_on) = 2026)': 'count() where paid_on >= 2026-01-01 and paid_on < 2027-01-01',
      'count(*) filter (where extract(year from paid_on) >= 2026)': 'count() where paid_on >= 2026-01-01',
      'count(*) filter (where paid_on > current_date)': 'count() where paid_on > today()',
      "count(*) filter (where paid_on > current_date - interval '30 days')": 'count() where days_between(paid_on, today()) < 30',
      'count(*) filter (where paid_on == current_date + interval 2 weeks)': 'count() where days_between(today(), paid_on) == 14',
      "count(*) filter (where paid_on > date_sub(current_date, interval '7' day))": 'count() where days_between(paid_on, today()) < 7',
      "count(*) filter (where paid_on > current_date - interval '1 month')": 'no: function: interval',
      'count(*) filter (where paid_on - interval 3 days > sent_on)': 'no: no_number',
      'count(*) filter (where sent_on > paid_on)': 'count() where sent_on > paid_on',
      'count(*) filter (where at > seen)': 'no: time_of_day',
      "count(*) filter (where paid_on between '2026-01-01' and '2026-01-31')": 'count() where paid_on >= 2026-01-01 and paid_on <= 2026-01-31',
    })
  })
  test('the value in the middle, and the one below which nine of ten lie', () => {
    each({
      'median(total)': 'median(total)',
      "median(total) filter (where state = 'paid')": 'median(total) where state == "paid"',
      "median(total) filter (where state = 'paid') / sum(net)": 'median(total, state == "paid") / sum(net)',
      "median(case when state = 'paid' then total end)": 'median(total) where state == "paid"',
      'median(total - net) / sum(net)': 'median(total - net) / sum(net)',
      '-median(-total)': '-median(-total)',
      'percentile_cont(0.5) within group (order by total)': 'median(total)',
      'percentile_cont(0.90) within group (order by total asc)': 'percentile(total, 0.9)',
      "percentile_cont(.9) within group (order by total desc) filter (where state = 'paid')": 'percentile(total, 0.1) where state == "paid"',
      'percentile(total, 0.25)': 'percentile(total, 0.25)',
      'quantile_cont(total, 0.75)': 'percentile(total, 0.75)',
      'approx_percentile(total, 0.9)': 'percentile(total, 0.9) [estimated]',
    })
  })
  test('what the map cannot say has its reason, and nothing is made of it', () => {
    each({
      'percentile_disc(0.9) within group (order by total)': 'no: function: percentile_disc',
      'percentile_cont(1) within group (order by total)': 'no: function: percentile_cont',
      'percentile(total)': 'no: function: percentile',
      'median(total, 2)': 'no: function: median',
      'median(distinct total)': 'no: function: median',
      "median(case when state = 'paid' then total else net end)": 'no: changes_values: case',
      'sum(total) over (order by paid_on)': 'no: over_rows',
      'sum(total) / (select sum(total) from orders)': 'no: query_inside',
      'count(*) filter (where exists (select 1))': 'no: query_inside',
      "string_agg(state, ',')": 'no: list',
      'array_agg(distinct state)': 'no: list',
      'sum(abs(total))': 'no: function: abs',
      'sum(round(total, 0))': 'no: function: round',
      'sum(total % 2)': 'no: function: %',
      'sum(distinct total)': 'no: function: sum',
      'case when sum(total) > 0 then 1 else 0 end': 'no: own_result',
      'nullif(sum(total), 0)': 'no: own_result',
      'total': 'no: not_readable: "total" has another value in each row, and nothing says what to make of them',
      "'paid'": 'no: no_number',
      "state || 'x'": 'no: no_number',
      'sum(': 'no: not_readable: it ends too early',
      'sum(total))': 'no: not_readable: ")" at character 11',
      "sum(total) filter (where state = 'paid": 'no: not_readable: a quote begins at character 34 and does not end',
      '': 'no: not_readable: it is empty',
      'sum(total); drop table orders': 'no: not_readable: "drop" at character 13',
      'delete from orders': 'no: not_readable: "from" at character 8',
      [`sum(case when state = '${HOLE}0${HOLE}' then 1 end)`]: `no: macro: ${HOLE}0${HOLE}`,
      [`sum(${HOLE}0${HOLE})`]: 'no: macro',
    })
    expect(say(`${'('.repeat(80)}sum(total)${')'.repeat(80)}`)).toBe('no: too_large')
    expect(say(`sum(total)${' + 1'.repeat(6_000)}`)).toBe('no: too_large')
    expect(say(`${'not '.repeat(5_000)}flag`)).toBe('no: too_large')
  })
  test('the unit of a distance of days is no name, wherever the formula is taken apart', () => {
    each({
      'avg(datediff(day, ordered_on, shipped_on))': 'average(days_between(ordered_on, shipped_on))', 'sum(case when flag then datediff(DAY, ordered_on, shipped_on) else 0 end)': 'sum(days_between(ordered_on, shipped_on)) where flag',
      'sum(date_diff(shipped_on, ordered_on, day))': 'sum(days_between(ordered_on, shipped_on))', 'sum(datediff(hour, ordered_on, shipped_on))': 'no: function: datediff',
    })
  })
  test('in Databricks a text may stand in double quotes, and a backslash begins a sign', () => {
    each({ 'count(*) filter (where state = "paid")': 'count() where state == "paid"', "count(*) filter (where state = 'O\\'Brien')": 'count() where state == "O\'Brien"', 'sum(`total`)': 'sum(total)' }, { doubleQuotes: 'text', backslash: true })
  })
})
