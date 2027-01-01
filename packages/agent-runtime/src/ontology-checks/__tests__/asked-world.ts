/**
 * The questions that every database is asked, and what somebody counts who has the rows in their hands (DAT-5): `asked-tests.ts` puts them to those with SQL, and
 * `asked-documents.ts` to those with documents.
 */
import { answerOf, type AnswerTable } from '../../own-tables/answer.ts'
import { askableOf, checkQuestion, rowsFor, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { FIGURE_TABLES, FIGURES_TODAY, figureMap, type FigureRows, type FigureTable } from '../../testing/figures.ts'

export const MAP = figureMap()
export const TABLES = [...FIGURE_TABLES]
export const ASKABLE = askableOf(MAP, TABLES, FIGURES_TODAY)
export const MIA = { id: 'u-7', email: 'Mia@Acme.test' }

/** Everything that a query can say, one by one. */
export const QUERIES = [
  // numbers of the company, by time and by thing
  'select turnover', "select turnover where during('last month')", "select date_trunc('month', order_day) as month, turnover from order where region = 'DACH' and during('this year', 'last year') group by 1 order by 1",
  "select date_trunc('month', order_day), turnover from order where during('this year to date', 'last year to date') and region = 'DACH' and region <> 'AT' group by 1",
  'select region, orders_on_time from order group by region order by 2', "select date_trunc('quarter', shipped_day) q, orders_on_time from order group by 1 having count(*) > 20 order by q desc",
  "select new_customers from customer where during('last year')", "select date_trunc('year', since), new_customers from customer group by 1", 'select reason, days_to_answer from complaint group by reason order by 2 desc, 1',
  'select turnover / count(*) as each, average_order from order', 'select turnover, average_order, orders_on_time from order group by state', 'select region, turnover from order group by region having turnover > 100000 order by turnover desc limit 3',
  // sums, counts and what is worked out of them
  'select sum(net_amount), avg(net_amount), min(net_amount), max(net_amount), count(*) from order', "select sum(net_amount) from order where region = 'XX' or order_no = 'nothing'", 'select avg(net_amount) from order where order_no = \'nothing\'',
  "select region, round(100 * sum(case when state = 'cancelled' then net_amount else 0 end) / sum(net_amount), 1) as share from order group by region order by share desc", "select count(*) filter (where state = 'open') as open, count(*) as every from order",
  'select count(distinct customer), count(distinct region), count(shipped_day) from order', 'select sum(net_amount) * 1.19 - 100 as gross, -sum(net_amount) from order', 'select sum(net_amount) / 0 from order',
  'select avg(days_between(order_day, shipped_day)) from order', 'select region, count(*) from order group by region having avg(days_between(order_day, shipped_day)) > 6.5', 'select max(shipped_day - order_day), min(order_day), max(order_day) from order group by region', "select count(*) from order where state = 'shipped' and shipped_day > promised_day",
  // from one time to another one
  'select avg(minutes_between(opened, closed)), max(hours_between(opened, closed)), min(hours_between(opened, closed)) from complaint', 'select reason, round(avg(hours_between(opened, closed)), 1) as hours from complaint group by reason order by 2 desc, 1',
  'select complaint_no, minutes_between(opened, closed) from complaint where hours_between(opened, closed) >= 24.5', "select count(*) filter (where datediff('minute', opened, closed) < 2880) from complaint where not closed is null",
  // groups of every kind
  "select date_trunc('week', order_day), count(*) from order where order_day >= '2025-12-15' and order_day < '2026-02-01' group by 1", "select date_trunc('day', order_day), count(*) from order where order_day between '2026-03-25' and '2026-04-05' group by 1 order by 1",
  'select date(order_day), sum(net_amount) from order group by 1 order by 2 desc limit 7', 'select year(order_day), quarter(order_day), sum(net_amount) from order group by 1, 2', 'select month(order_day), count(*) from order group by 1 order by 1', 'select weekday(order_day), count(*) from order group by 1 order by 1',
  "select case when net_amount < 500 then 'small' when net_amount < 2000 then 'middle' else 'large' end as size, count(*), sum(net_amount) from order group by 1", 'select state, region, count(*) from order group by state, region order by 3 desc, 1, 2 limit 6',
  'select city, count(*) from customer group by city', 'select blocked, count(*) from customer group by blocked', 'select shipped_day, count(*) from order group by shipped_day order by 2 desc limit 1', 'select distinct region from order', 'select distinct region, state from order',
  // rows
  "select order_no, order_day, region, net_amount, state, shipped_day from order where state = 'open' order by net_amount desc limit 10", 'select name, city, since, blocked from customer where blocked = true', 'select name, list_price, weight, list_price / weight as each from product order by list_price',
  'select complaint_no, opened, closed, reason from complaint where closed is null', 'select order_no from order order by order_no limit 4', 'select order_no, days_between(order_day, shipped_day) as days from order where days_between(order_day, shipped_day) > 13',
  // conditions
  "select count(*) from order where region in ('DE', 'AT') and not state = 'cancelled'", "select count(*) from order where region not in ('DE', 'AT')", "select count(*) from order where shipped_day is null", "select count(*) from order where shipped_day is not null and shipped_day <= promised_day",
  "select count(*) from customer where name like '%gmbh%'", "select name from customer where name like 'O''N%'", "select name from customer where contains(name, '100%')", "select name from customer where starts_with(name, 'falke_')", "select name from customer where lower(name) = 'café zürich'", "select count(*) from customer where name like '%&%' or name like '%京%'",
  "select count(*) from customer where city is null", "select count(*) from customer where city <> 'Wien'", "select count(*) from customer where city = 'Wien' or (blocked and segment = 'web')", "select count(*) from order where year(order_day) = 2026 and month(order_day) in (1, 2)",
  "select count(*) from order where order_day = '2027-01-01'", "select count(*) from order where order_day = '2026-12-31'", "select count(*) from order where date_trunc('month', order_day) = '2026-12-01'", "select count(*) from order where order_day >= date_trunc('year', current_date)",
  "select count(*) from order where order_day >= current_date - interval '90 days'", 'select count(*) from order where net_amount between 100 and 200.5', 'select count(*) from product where list_price * 2 > weight + 150', 'select count(*) from product where not list_price / weight > 40', "select count(*) from order where during(order_day, 'last week')",
  // several tables
  'select c.segment, turnover from order o join customer c on o.customer = c.customer_no group by c.segment order by 2 desc', 'select c.name, count(*), turnover from order o join customer c on o.customer = c.customer_no group by c.name order by 3 desc limit 5',
  "select p.group, sum(l.pieces), sum(l.line_amount) from order_line l join product p on l.product = p.product_no join order o on l.order_no = o.order_no where o.state <> 'cancelled' and during(o.order_day, 'last year') group by p.group",
  "select p.name, pieces_sold from order_line l join product p on l.product = p.product_no group by p.name order by 2 desc, 1 limit 3", 'select currency, sum(amount), count(*) from invoice where paid_day is null group by currency', "select sum(amount) from invoice where currency = 'CHF' and paid_day is null and due_day < current_date",
  "select c.name, sum(i.amount) from invoice i join customer c on i.customer = c.customer_no where i.currency = 'EUR' and i.paid_day is null group by c.name order by 2 desc limit 5", 'select c.name, count(o.order_no) from customer c left join order o on o.customer = c.customer_no group by c.name order by 2, 1 limit 12',
  'select o.region, count(*) from complaint k join order o on k.about_no = o.order_no group by o.region', 'select p.name, count(*) from complaint k join product p on k.about_no = p.product_no group by p.name order by 2 desc, 1', "select k.reason, count(*), count(distinct o.order_no) from complaint k left join order o on k.about_no = o.order_no group by k.reason",
]

/** Of these a person sees another answer than the next one. */
/** Of each the first column is that of the order. The last three have an order that no index has: of a part of a day, of a number that is worked out, and of a second column behind minutes. */
export const IN_AN_ORDER = [
  'select opened, complaint_no from complaint order by opened desc', 'select opened, complaint_no from complaint order by opened', 'select order_day, order_no from order order by order_day desc',
  'select shipped_day, order_no, net_amount from order order by shipped_day desc', "select net_amount, order_no from order where state <> 'open' order by net_amount", 'select name, customer_no from customer order by name desc', 'select city from customer order by city',
  'select o.order_day, o.order_no, c.name from order o join customer c on o.customer = c.customer_no order by o.order_day desc',
  "select date_trunc('month', order_day) as month, order_no from order order by 1 desc", 'select net_amount * 2 as twice, order_no from order order by 1 desc', 'select opened, complaint_no from complaint order by opened desc, complaint_no',
]
export const OF_A_PERSON = ['select region, count(*), sum(net_amount) from order group by region', 'select turnover', 'select order_no from order order by net_amount desc limit 500', 'select c.name, turnover from order o join customer c on o.customer = c.customer_no group by c.name', 'select c.name, count(o.order_no) from customer c left join order o on o.customer = c.customer_no group by c.name']

/** Questions put together by chance, the same ones in each run. Some of them are refused, and most are not. */
export function madeUp(count: number, first = 11_959): string[] {
  let seed = first
  const next = (below: number): number => { seed = (seed * 48_271) % 2_147_483_647; return seed % below }
  const of = <T>(all: readonly T[]): T => all[next(all.length)]!
  const some = <T>(all: readonly T[], most: number): T[] => all.filter(() => next(all.length) < most)
  const conditions = [
    "o.region = 'DACH'", "o.region <> 'DE'", "o.region in ('FR', 'IT', 'NL')", "o.state = 'shipped'", "o.state <> 'cancelled'", 'o.shipped_day is null', 'o.shipped_day <= o.promised_day', "during(o.order_day, 'last year')", "during(o.order_day, 'last quarter', 'last quarter, a year before')",
    'o.net_amount > 1000', 'o.net_amount * 2 < 1500', 'days_between(o.order_day, o.shipped_day) >= 7', "o.order_day < '2026-03-29'", 'weekday(o.order_day) > 5', "c.segment = 'key'", "c.segment <> 'web'", 'c.blocked', 'not c.blocked', 'c.city is not null', "c.name like '%e%'", "c.since >= '2025-06-01'", "(c.city = 'Bern' or o.region = 'CH')",
  ]
  const keys = ['o.region', 'o.state', 'c.segment', 'c.city', 'c.blocked', "date_trunc('month', o.order_day)", "date_trunc('quarter', o.shipped_day)", "date_trunc('week', c.since)", 'year(o.order_day)', "case when o.net_amount > 1500 then 'large' else 'small' end"]
  const numbers = ['count(*)', 'sum(o.net_amount)', 'turnover', 'avg(o.net_amount)', 'min(o.net_amount)', 'max(o.net_amount)', 'count(distinct o.customer)', 'orders_on_time', 'count(o.shipped_day)', "sum(case when o.state = 'open' then o.net_amount else 0 end)", 'avg(days_between(o.order_day, o.shipped_day))', 'sum(o.net_amount) / count(*)', 'round(turnover / count(distinct o.customer), 2)', 'max(o.shipped_day)']
  return Array.from({ length: count }, () => {
    const [by, asks, where] = [some(keys, 2), some(numbers, 3), some(conditions, 2)]
    if (asks.length === 0) asks.push(of(numbers))
    const items = [...by, ...asks]
    const having = next(4) === 0 ? ` having count(*) > ${next(30)}` : next(8) === 0 ? ' having not avg(o.net_amount) > 1200' : ''
    const order = next(2) === 0 ? ` order by ${by.length + 1}${of([' desc', ''])}${by.map((_, at) => `, ${at + 1}`).join('')}${next(2) === 0 ? ` limit ${1 + next(9)}` : ''}` : ''
    return `select ${items.join(', ')} from order o ${of(['join', 'left join'])} customer c on o.customer = c.customer_no${where.length > 0 ? ` where ${where.join(of([' and ', ' and ', ' or ']))}` : ''}${by.length > 0 ? ` group by ${by.map((_, at) => at + 1).join(', ')}` : ''}${having}${order}`
  })
}

export const checked = (query: string, today = FIGURES_TODAY, limit = 1000): CheckedQuestion => {
  const found = checkQuestion(query, ASKABLE, { today, limit })
  if (!found.ok) throw new Error(`${query}\n${found.problems.map(({ message }) => message).join('\n')}`)
  return found.question
}
const here = (rows: FigureRows, question: CheckedQuestion, roles: string[], today = FIGURES_TODAY) =>
  answerOf(question, (id): AnswerTable => ({ fields: MAP.objects[id]!.fields, rows: rows[id as FigureTable], zone: MAP.objects[id]!.questions!.time_zone ?? 'UTC', seen: rowsFor(MAP.objects[id]!, roles)!.where }), { today, person: MIA })
/** Two systems sort letters in two ways, so lines are compared in their order only when numbers and days alone make it. */
const isSorted = (question: CheckedQuestion): boolean => question.order.length > 0 && question.order.every(({ by }) => !('key' in by) || question.keys[by.key]!.kind !== 'field')
/** What is cut off after so many lines depends on the order of letters too. */
const isCut = (question: CheckedQuestion, lines: unknown[]): boolean => lines.length > question.limit && !isSorted(question)
/** The lines that a database gives. */
export type Asked = (question: CheckedQuestion, roles: string[], today: string) => Promise<Array<Array<string | null>>>
/** What a database answers beside what somebody counts here. Null: the same. */
export const wrongIn = (rows: FigureRows, there: Asked) => async (query: string, roles: string[], today = FIGURES_TODAY): Promise<unknown> => {
  const question = checked(query, today)
  let answer: unknown[]
  try { answer = await there(question, roles, today) } catch (error) { return { query, there: (error as Error).message } }
  const wanted = here(rows, question, roles, today)
  if (isCut(question, wanted)) return answer.length === wanted.length ? null : { query, there: answer.length, here: wanted.length }
  // lines that are the same for the order can change their places, and the keys at its end are texts
  const way = (lines: unknown[]) => lines.map((line) => JSON.stringify(line)).sort()
  return JSON.stringify(way(answer)) === JSON.stringify(way(wanted)) ? null : { query, there: answer.slice(0, 4), here: wanted.slice(0, 4), lines: [answer.length, wanted.length] }
}
