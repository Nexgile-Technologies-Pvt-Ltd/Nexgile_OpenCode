/** What a program says about the lines of an answer. Each sentence is worked out here by hand. */
import { describe, expect, test } from 'bun:test'
import { factsOf, type AnswerLine } from '../index.ts'
import { asked } from './world.ts'

const facts = (query: string, lines: AnswerLine[], { isMore = false, today }: { isMore?: boolean; today?: string } = {}) => factsOf(asked(query, undefined, today), lines, isMore)
/** The same with words for the values of the first column. */
const inWords = (words: Record<string, string>, query: string, lines: AnswerLine[], isMore = false) => { const one = asked(query); return factsOf({ ...one, columns: one.columns.map((column, at) => (at === 0 ? { ...column, words } : column)) }, lines, isMore) }
const months = (year: string, values: Array<string | null>): AnswerLine[] => values.map((value, at) => [`${year}-${String(at + 1).padStart(2, '0')}`, value])
const BY_MONTH = (periods: string) => `select date_trunc('month', order_day), turnover from order where during(${periods}) group by 1 order by 1`

/** What stands first where a query with numbers of the company chooses no time. */
const ALWAYS = 'The query chooses no time: "Turnover" counts all days that there are, and not one year, quarter or month.'

describe('one time beside another one', () => {
  test('says the difference, and which months went the other way', () => {
    const lines = [...months('2026', ['100.00', '200.00', '300.00', '400.00', '500.00']), ...months('2027', ['110.00', '180.00', '330.00', '440.00', '566.00'])]
    expect(facts(BY_MONTH("'this year to date', 'last year to date'"), lines, { today: '2027-05-31' })).toEqual([
      '"this year to date" is 2027-01-01 to 2027-05-31.',
      '"last year to date" is 2026-01-01 to 2026-05-31.',
      // 1626 - 1500 = 126, and 126 / 1500 = 8.4 %
      'Turnover: 1626.00 EUR in "this year to date", 1500.00 EUR in "last year to date". That is 126.00 EUR more, which is 8.4 %.',
      'Turnover was lower than before only in 2027-02 (20.00 EUR less).',
    ])
  })
  test('leaves out what is not over yet, on both sides', () => {
    const lines = [...months('2026', Array.from({ length: 12 }, () => '100.00')), ...months('2027', ['110.00', '110.00', '110.00', '110.00', '110.00', '3.00'])]
    expect(facts(BY_MONTH("'this year', 'last year'"), lines).slice(2)).toEqual([
      '"this year" is not over yet: today is 2027-06-01. Compared are only the times that are over, 2027-01 to 2027-05, with 2026-01 to 2026-05.',
      'Turnover: 550.00 EUR in "this year", 500.00 EUR in "last year". That is 50.00 EUR more, which is 10 %.',
      'Turnover was higher than before in each of these 5.',
    ])
    expect(facts("select year(order_day), turnover from order where during('this year', 'last year') group by 1", [['2026', '1200.00'], ['2027', '553.00']]).slice(2)).toEqual(['"this year" is not over yet: today is 2027-06-01. So it is not compared with "last year".'])
    // on the first day of a year nothing of it is over
    expect(facts(BY_MONTH("'this year', 'last year'"), months('2026', ['5.00', '6.00']), { today: '2027-01-01' }).slice(2)).toEqual(['"this year" is not over yet: today is 2027-01-01. So it is not compared with "last year".'])
  })
  test('of a different length is not worked out', () => {
    expect(facts(BY_MONTH("'last month', 'last quarter'"), [['2027-01', '1.00'], ['2027-02', '2.00'], ['2027-03', '3.00'], ['2027-05', '9.00']]).slice(2)).toEqual(['Turnover: 9.00 EUR in "last month", 6.00 EUR in "last quarter". The two are not equally long, so no difference is worked out.'])
    // half a month beside a whole one
    expect(facts(BY_MONTH("'this month to date', 'last month'"), [['2027-05', '10.00'], ['2027-06', '4.00']], { today: '2027-06-15' }).slice(2)).toEqual(['Turnover: 4.00 EUR in "this month to date", 10.00 EUR in "last month". The two are not equally long, so no difference is worked out.'])
    // February and the one of a year with 29 days
    expect(facts(BY_MONTH("'2028-02', '2027-02'"), [['2027-02', '28.00'], ['2028-02', '29.00']], { today: '2028-03-01' }).at(-1)).toBe('Turnover: 29.00 EUR in "2028-02", 28.00 EUR in "2027-02". That is 1.00 EUR more, which is 3.6 %.')
  })
  test('a month without a row counts as nothing in a sum, and is left out of an average', () => {
    const sums = facts(BY_MONTH("'2026-Q1', '2027-Q1'"), [['2026-01', '10.00'], ['2026-02', '10.00'], ['2026-03', '10.00'], ['2027-01', '20.00'], ['2027-03', '20.00']])
    expect(sums.slice(2)).toEqual(['Turnover: 40.00 EUR in "2027-Q1", 30.00 EUR in "2026-Q1". That is 10.00 EUR more, which is 33.3 %.', 'Turnover was lower than before only in the time after 2026-02 (10.00 EUR less).'])
    const averages = facts("select date_trunc('month', order_day), average_order from order where during('2026-Q1', '2027-Q1') group by 1", [['2026-01', '10.00'], ['2026-02', '10.00'], ['2026-03', '10.00'], ['2027-01', '20.00'], ['2027-03', '20.00']])
    // two averages have no sum, and two of three months say little about a quarter
    expect(averages.slice(2)).toEqual([])
    expect(facts("select date_trunc('month', order_day), average_order from order where during('last month', 'last month, a year before') group by 1", [['2026-05', '10.00'], ['2027-05', '12.50']]).at(-1)).toBe('Average order: 12.50 EUR in "last month", 10.00 EUR in "last month, a year before". That is 2.50 EUR more, which is 25 %.')
  })
  test('a part of a hundred differs by points, and nothing is a percentage of nothing', () => {
    const onTime = "select year(shipped_day), orders_on_time from order where during('2025', '2026') group by 1"
    expect(facts(onTime, [['2025', '79.1762'], ['2026', '82.5']]).at(-1)).toBe('Orders on time: 82.5 % in "2026", 79.1762 % in "2025". That is 3.3238 percentage points more.')
    const years = "select year(order_day), turnover from order where during('2025', '2026') group by 1"
    expect(facts(years, [['2025', '0.00'], ['2026', '5.00']]).at(-1)).toEndWith('That is 5.00 EUR more.')
    expect(facts(years, [['2025', '-10.00'], ['2026', '5.00']]).at(-1)).toEndWith('That is 15.00 EUR more.')
    expect(facts(years, [['2025', '5.00'], ['2026', '5.00']]).at(-1)).toEndWith('That is the same.')
    expect(facts(years, [['2025', '10.00'], ['2026', '0.00']]).at(-1)).toEndWith('That is 10.00 EUR less, which is 100 %.')
    expect(facts(years, [['2026', '5.00']]).at(-1)).toEndWith('5.00 EUR in "2026", 0 EUR in "2025". That is 5.00 EUR more.')
  })
  test('goes by group, the largest change first', () => {
    const lines: AnswerLine[] = [['AT', '2025', '100.00'], ['AT', '2026', '90.00'], ['DE', '2025', '1000.00'], ['DE', '2026', '1100.00'], [null, '2026', '5.00']]
    expect(facts("select region, year(order_day), turnover from order where during('2025', '2026') group by 1, 2", lines).slice(2)).toEqual([
      'Region: AT is Austria, DE is Germany.',
      'Turnover: 1195.00 EUR in "2026", 1100.00 EUR in "2025". That is 95.00 EUR more, which is 8.6 %.',
      'Turnover by group, the largest changes first: Germany 100.00 EUR more, which is 10 %; Austria 10.00 EUR less, which is 10 %; (empty) 5.00 EUR more.',
    ])
  })
  test('a year and a month in two columns name a month too, also when nobody wrote the two years in words', () => {
    const lines: AnswerLine[] = [['2025', '1', '10.00'], ['2025', '2', '10.00'], ['2025', '3', '10.00'], ['2026', '1', '5.00'], ['2026', '2', '12.00'], ['2026', '3', '14.00']]
    const query = "select year(order_day), month(order_day), turnover from order where order_day >= '2025-01-01' and order_day < '2027-01-01' group by 1, 2"
    expect(facts(query, lines)).toEqual(['Turnover: 31.00 EUR in "2026", 30.00 EUR in "2025". That is 1.00 EUR more, which is 3.3 %.', 'Turnover was lower than before only in 2026-01 (5.00 EUR less).'])
  })
  test('up and down in many months names the furthest ones', () => {
    const old = Array.from({ length: 12 }, () => '100.00')
    const now = ['150.00', '90.00', '101.00', '102.00', '103.00', '20.00', '99.00', '98.00', '104.00', '100.00', '100.00', '97.00']
    expect(facts(BY_MONTH("'2025', '2026'"), [...months('2025', old), ...months('2026', now)]).at(-1)).toBe('Turnover was higher than before in 5 and lower in 5 of these 12. The furthest up was 2026-01 (50.00 EUR more), the furthest down 2026-06 (80.00 EUR less).')
  })
  test('a line that belongs to both times, or to none, makes no comparison', () => {
    const query = BY_MONTH("'last 30 days', 'last 30 days, 30 days before'")
    expect(facts(query, [['2027-04', '1.00'], ['2027-05', '2.00']]).filter((one) => one.includes('That is'))).toEqual([])
    expect(facts("select region, turnover from order where during('2025', '2026') group by 1", [['DE', '1.00'], ['AT', '2.00']]).slice(2)).toEqual(['Region: DE is Germany, AT is Austria.', 'Turnover of all 2 lines together: 3.00 EUR.'])
  })
})

describe('the lines of one answer', () => {
  test('are added up when they can be, and the largest is a part of all', () => {
    expect(facts('select region, turnover, count(*) from order group by 1', [['DE', '60.10', '3'], ['AT', '30.00', '1'], ['CH', '9.90', '4']])).toEqual([
      ALWAYS,
      'Region: DE is Germany, AT is Austria, CH is Switzerland.',
      'Turnover of all 3 lines together: 100.00 EUR.',
      'Turnover is highest for Germany (60.10 EUR, which is 60.1 % of all) and lowest for Switzerland (9.90 EUR).',
      'Orders of all 3 lines together: 8.',
      'Orders is highest for Switzerland (4, which is 50 % of all) and lowest for Austria (1).',
    ])
    expect(facts('select region, average_order, count(distinct customer) from order group by 1', [['DE', '60.10', '3'], ['AT', '30.00', '3'], ['CH', '9.90', '3']])).toEqual([ALWAYS.replace('Turnover', 'Average order'), 'Region: DE is Germany, AT is Austria, CH is Switzerland.', 'Average order is highest for Germany (60.10 EUR) and lowest for Switzerland (9.90 EUR).', 'Customer is the same in each line.'])
    // a credit is no part of what was sold
    // of several with the same number none has the most alone
    const orders = (...counts: string[]) => facts('select customer.name, count(*) as n from order join customer on order.customer = customer.customer_no group by 1', counts.map((n, at) => [String.fromCharCode(65 + at), n])).at(-1)
    expect(orders('4', '4', '1', '4', '2', '2')).toBe('n is highest for A; B and D alike (4, each is 23.5 % of all) and lowest for C (1).')
    expect(orders('9', '1', '1')).toBe('n is highest for A (9, which is 81.8 % of all) and lowest for B and C alike (1).')
    expect(orders('9', '1', '1', '1', '1', '1', '1')).toBe('n is highest for A (9, which is 60 % of all) and lowest for 6 of them, each with the same, such as B (1).')
    expect(facts('select region, turnover from order group by 1', [['DE', '60.10'], ['AT', '30.00'], ['CH', '-9.90']]).at(-1)).toBe('Turnover is highest for Germany (60.10 EUR) and lowest for Switzerland (-9.90 EUR).')
  })
  test('nothing is added up when lines are missing, when they are single rows, or when the amounts have several currencies', () => {
    expect(facts('select region, turnover from order group by 1', [['DE', '1.00'], ['AT', '1.00']], { isMore: true })).toEqual([ALWAYS, 'Region: DE is Germany, AT is Austria.', 'There are more lines than these 2, so nothing is added up over them.'])
    expect(facts('select order_no, net_amount from order', [['1', '1.00'], ['2', '1.00'], ['3', '1.00']])).toEqual([])
    expect(facts('select currency, sum(amount) from invoice group by currency', [['EUR', '1.00'], ['CHF', '1.00']])).toEqual([])
    expect(facts('select currency, sum(amount) from invoice group by currency', [['EUR', '1.00'], ['CHF', '1.00'], [null, '3.00']])).toEqual([])
  })
  test('no line is said, and one line says nothing more', () => {
    expect(facts("select region, turnover from order where during('last month') group by 1", [])).toEqual(['"last month" is 2027-05-01 to 2027-05-31.', 'No row fits this question.'])
    expect(facts('select turnover from order', [['12.00']])).toEqual([ALWAYS])
    expect(facts("select turnover from order where during('yesterday')", [['12.00']])).toEqual(['"yesterday" is 2027-05-31.'])
  })
  test('two amounts of one kind in one line are held against each other', () => {
    expect(facts("select sum(net_amount) filter (where region = 'DE') as germany, sum(net_amount) filter (where region = 'AT') as austria from order", [['30.00', '20.00']])).toEqual(['germany is 10.00 EUR more, which is 50 % beside austria.'])
    expect(facts('select turnover, average_order from order', [['30.00', '20.00']])).toEqual([ALWAYS.replace('"Turnover" counts', '"Turnover" and "Average order" count')])
  })
  test('of a thousand lines are ready in a moment, and there are never many sentences', () => {
    const lines = Array.from({ length: 1000 }, (_, at): AnswerLine => [`C-${at}`, `${at}.25`, String(at), `${at}.50`])
    const began = performance.now()
    const all = facts('select customer.name, turnover, count(*), sum(net_amount) from order join customer on order.customer = customer.customer_no group by 1', lines)
    expect(performance.now() - began).toBeLessThan(200)
    expect(all[1]).toBe('Turnover of all 1000 lines together: 499750.00 EUR.')
    expect(all.length).toBeLessThanOrEqual(12)
  })
})

describe('a query that chooses no time', () => {
  const always = (query: string): string[] => facts(query, [['1.00']]).filter((one) => one.startsWith('The query chooses no time'))
  test('says that its numbers count all days, so that whoever was asked for a quarter and forgot it notices', () => {
    for (const query of ['select turnover from order', "select region, turnover from order where region = 'DE' group by 1", 'select 2 * turnover from order']) expect([query, always(query)]).toEqual([query, [ALWAYS]])
  })
  test('says nothing where a time is chosen in any way, and of what nobody has given a day', () => {
    for (const query of [
      "select turnover from order where during('2026')", "select turnover filter (where during('2026-Q4')) from order", "select turnover from order where order_day >= '2026-01-01'", 'select year(order_day), turnover from order group by 1',
      "select date_trunc('month', order_day), turnover from order group by 1", 'select count(*) from order', 'select sum(net_amount) from order', 'select order_no from order',
    ]) expect([query, always(query)]).toEqual([query, []])
  })
})

describe('what people call a value', () => {
  const WAYS = { 10: 'web', 20: 'shop', 30: 'phone', 40: 'fair' }
  const query = 'select region, turnover from order group by 1'
  test('stands there for each value in the lines, and in every other sentence in the place of the value', () => {
    expect(inWords(WAYS, query, [['10', '60.00'], ['20', '30.00'], ['30', '10.00']])).toEqual([
      ALWAYS, 'Region: 10 is web, 20 is shop, 30 is phone.', 'Turnover of all 3 lines together: 100.00 EUR.', 'Turnover is highest for web (60.00 EUR, which is 60 % of all) and lowest for phone (10.00 EUR).',
    ])
    expect(inWords(WAYS, query, [['10', '60.00'], [null, '30.00']])[1]).toBe('Region: 10 is web.')
    expect(inWords(WAYS, query, [['20', '1.00']], true)).toEqual([ALWAYS, 'Region: 20 is shop.', 'There are more lines than these 1, so nothing is added up over them.'])
    expect(inWords(WAYS, `select region, year(order_day), turnover from order where during('2025', '2026') group by 1, 2`, [['10', '2025', '100.00'], ['20', '2025', '50.00'], ['10', '2026', '110.00'], ['20', '2026', '20.00']]).at(-1))
      .toBe('Turnover by group, the largest changes first: shop 30.00 EUR less, which is 60 %; web 10.00 EUR more, which is 10 %.')
  })
  test('is not said where a value has none, where it is the same, and where there are too many', () => {
    const lines: AnswerLine[] = [['10', '60.00'], ['50', '30.00'], ['30', '10.00']]
    expect(inWords(WAYS, query, lines)).toEqual([ALWAYS, 'Turnover of all 3 lines together: 100.00 EUR.', 'Turnover is highest for 10 (60.00 EUR, which is 60 % of all) and lowest for 30 (10.00 EUR).'])
    expect(inWords(WAYS, query, [['10', '60.00'], ['constructor', '30.00']])).toEqual([ALWAYS, 'Turnover of all 2 lines together: 90.00 EUR.'])
    expect(inWords({ DE: 'DE', AT: 'AT' }, query, [['DE', '1.00'], ['AT', '2.00']])).toEqual([ALWAYS, 'Turnover of all 2 lines together: 3.00 EUR.'])
    const many = Object.fromEntries(Array.from({ length: 31 }, (_, at) => [String(at), `way ${at}`]))
    expect(inWords(many, query, Object.keys(many).map((one): AnswerLine => [one, '1.00']))).toEqual([ALWAYS, 'Turnover of all 31 lines together: 31.00 EUR.', 'Turnover is the same in each line.'])
    expect(inWords(WAYS, query, [])).toEqual([ALWAYS, 'No row fits this question.'])
  })
})
