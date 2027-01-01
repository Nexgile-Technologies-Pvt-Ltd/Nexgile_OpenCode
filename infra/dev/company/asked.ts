/**
 * The 100 questions with a known answer (`questions.yaml`) as somebody writes them who has the right map and nothing else: with the names of the map, as one SELECT over several systems
 * (docs/agents/questions-across.md). A model writes such queries. These are written by hand, so that the way from a query to an answer can be tried without one.
 *
 * Some need two queries, because their two numbers stand on different rows: what was sold, and what was planned. And some give another number than the known one, because the map cannot say
 * yet what it takes: then `off` names the trap of `traps.yaml`.
 */
import type { Company } from './truth.ts'

export interface Asked {
  /** One query, or the several ones that the answer is worked out of. */
  queries: string[]
  /** The answer is how many lines come back: customers with more than one site, for example. */
  isCount?: true
  /** What the known answer calls a value of the first column. */
  called?: Readonly<Record<string, string>>
  /** What keeps a single query from the known answer. */
  off?: string
}

type Euros = (amount: string, months: readonly [from: string, until: string], more?: string) => string
const between = (day: string, from: string, until: string): string => `${day} between '${from}' and '${until}'`
const in2026 = (day: string): string => between(day, '2026-01-01', '2026-12-31')
const RUNS = "k.begins_on <= '2026-12-31' and (k.ends_on is null or k.ends_on >= '2026-12-31')"
/** Orders that count: not cancelled, and not of our own tests. Who is in the ERP alone is no test. */
const SALES = 'from "order" o left join customer c on c.customer_no = o.customer_no'
const COUNTS = "o.state <> 'X' and not c.is_test"
/** The same as rows that only choose. */
const ordered = (when: string, customer = 'c.customer_no'): string => `exists (select 1 from "order" o where o.customer_no = ${customer} and o.state <> 'X' and ${when})`
const LAST_90 = between('o.ordered_on', '2026-10-03', '2026-12-31')
const INVOICES = 'from invoice i join "order" o on o.order_no = i.order_no left join customer c on c.customer_no = o.customer_no'
const LINES = 'from order_line l join "order" o on o.order_no = l.order_no left join customer c on c.customer_no = o.customer_no'
const LETTERS = 'from claim_letter q left join customer c on c.id = q.client_id'
const CLAIMS = 'count(distinct q.claim_no)'
const WON = "x.stage = 'Closed Won'"
const IS_OPEN = "x.stage not like 'Closed%'"
const DEALS = 'from opportunity x join customer c on c.account_id = x.account_id'
const PARCELS = 'from parcel s join customer c on c.customer_no = s.customer_key'
const OVERDUE = "i.cancelled is null and i.paid_on is null and i.due_on < '2026-12-31'"
const CLAIMED = `exists (select 1 from claim_letter q where q.client_id = c.id and ${in2026('q.written_at')})`
/** As the ERP writes it. */
const LAMP_20 = "'000000000000000020'"
const ONCE = 'several letters of one claim'

const questions = (eur: Euros): Record<string, Asked | string> => {
  const sold = (from: string, until: string, more?: string): string => eur('o.net_amount', [from, until], more)
  const all = ['2024-01', '2026-12'] as const
  return {
    // CRM and ERP
    'turnover-2026-by-country': { queries: [`select c.country, ${sold('2026-01', '2026-12')} ${SALES} where ${COUNTS} and ${in2026('o.ordered_on')} group by 1`], off: 'only_one_system' },
    'turnover-november': `select ${sold('2026-11', '2026-11')} ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-11-01', '2026-11-30')}`,
    'turnover-fourth-quarter-by-region': { queries: [`select c.region, ${sold('2026-10', '2026-12')} ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-10-01', '2026-12-31')} group by 1`], off: 'only_one_system' },
    'orders-december': `select count(*) ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-12-01', '2026-12-31')}`,
    'orders-third-quarter': `select count(*) ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-07-01', '2026-09-30')}`,
    'turnover-this-year-so-far': `select ${sold('2026-01', '2026-12')} ${SALES} where ${COUNTS} and ${in2026('o.ordered_on')}`,
    customers: { queries: [`select count(*) from customer c where not c.is_test and c.left_at is null and c.merged_into is null and ${ordered("o.ordered_on >= '2024-01-01'")}`], off: 'only_one_system' },
    'active-customers': `select count(distinct o.customer_no) ${SALES} where ${COUNTS} and ${LAST_90}`,
    'active-customers-france': { queries: [`select count(distinct o.customer_no) ${SALES} where ${COUNTS} and c.country = 'FR' and ${LAST_90}`, `select count(distinct o.customer_no) ${SALES} where ${COUNTS} and c.country = 'FR' and ${between('o.ordered_on', '2025-10-03', '2025-12-31')}`], off: 'two_numbers' },
    'five-largest-customers': `select c.name, ${sold('2026-01', '2026-12')} ${SALES} where ${COUNTS} and ${in2026('o.ordered_on')} group by 1 order by 2 desc limit 5`,
    'largest-customers-2025': { queries: [`select c.name, ${sold('2025-01', '2025-12')} ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2025-01-01', '2025-12-31')} group by 1 order by 2 desc limit 3`], off: 'two_numbers' },
    'customers-who-ordered-in-2025': { queries: [`select count(distinct o.customer_no) ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2025-01-01', '2025-12-31')}`], off: 'two_numbers' },
    'turnover-of-key-accounts': `select 100.0 * ${sold('2026-01', '2026-12', 'c.key_account')} / ${sold('2026-01', '2026-12')} ${SALES} where ${COUNTS} and ${in2026('o.ordered_on')}`,
    'turnover-by-branch': `select c.branch, ${sold('2026-07', '2026-12')} ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-07-01', '2026-12-31')} group by 1`,
    'average-order-december': `select ${sold('2026-12', '2026-12')} / count(*) ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-12-01', '2026-12-31')}`,
    'web-share-november': `select 100.0 * count(*) filter (where o.channel = '10') / count(*) ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-11-01', '2026-11-30')}`,
    'turnover-change-november': `select 100.0 * (${sold('2026-11', '2026-11', between('o.ordered_on', '2026-11-01', '2026-11-30'))} / ${sold('2026-10', '2026-10', between('o.ordered_on', '2026-10-01', '2026-10-31'))} - 1) ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-10-01', '2026-11-30')}`,
    'orders-on-time-december': `select 100.0 * count(*) filter (where o.sent_on <= o.promised_on) / count(*) ${SALES} where ${COUNTS} and ${between('o.sent_on', '2026-12-01', '2026-12-31')}`,
    'margin-third-quarter': { queries: [`select ${eur('l.net_amount', ['2026-07', '2026-09'])} ${LINES} where ${COUNTS} and ${between('o.ordered_on', '2026-07-01', '2026-09-30')}`, `select sum(l.pieces * p.standard_cost) ${LINES} join product p on p.product_no = l.product_no where ${COUNTS} and ${between('o.ordered_on', '2026-07-01', '2026-09-30')}`] },
    'turnover-by-product-group': `select g.name, ${eur('l.net_amount', ['2026-01', '2026-12'])} ${LINES} join product p on p.product_no = l.product_no join product_group g on g."group" = p."group" and g.language = 'E' where ${COUNTS} and ${in2026('o.ordered_on')} group by 1`,
    'pieces-of-lamp-20': `select sum(l.pieces) ${LINES} where l.product_no = ${LAMP_20} and ${COUNTS} and ${in2026('o.ordered_on')}`,
    'first-orders-fourth-quarter': `select count(*) from customer c where not c.is_test and ${ordered(between('o.ordered_on', '2026-10-01', '2026-12-31'))} and not ${ordered("o.ordered_on < '2026-10-01'")}`,
    'service-contract-without-order': { queries: [`select count(distinct c.account_no) from contract k join customer c on c.account_no = k.account_no where k.kind = 'service' and ${RUNS} and not ${ordered(between('o.ordered_on', '2026-07-05', '2026-12-31'))}`], off: 'doubles' },
    'turnover-under-frame-contracts': `select ${sold('2026-10', '2026-12')} ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-10-01', '2026-12-31')} and exists (select 1 from contract k where k.account_no = c.account_no and k.kind = 'frame' and ${RUNS})`,
    'overdue-invoices': `select ${eur('i.amount', all)} ${INVOICES} where i.cancelled is null and i.paid_on is null and i.due_on < '2026-12-31' and not c.is_test`,
    'left-customers-bought-2025': `select ${sold('2025-01', '2025-12')} ${SALES} where ${COUNTS} and c.left_at is not null and ${between('o.ordered_on', '2025-01-01', '2025-12-31')}`,
    'accounts-that-never-ordered': `select count(*) from customer c where not c.is_test and c.left_at is null and c.merged_into is null and not ${ordered("o.ordered_on >= '2024-01-01'")}`,
    'orders-on-30-september': `select count(*) ${SALES} where ${COUNTS} and o.ordered_on = '2026-09-30'`,
    'running-contracts': `select sum(k.monthly_fee) from contract k where ${RUNS}`,
    'products-on-sale': "select count(*) from product p where p.last_day_of_sale is null or p.last_day_of_sale > '2026-12-31'",
    'over-credit-limit': { queries: [`select c.name ${INVOICES} where i.cancelled is null and i.paid_on is null and not c.is_test group by 1 having ${eur('i.amount', all)} > max(c.credit_limit)`], isCount: true },
    'invoices-paid-late-fourth-quarter': `select 100.0 * count(*) filter (where i.paid_on > i.due_on) / count(*) ${INVOICES} where not c.is_test and ${between('i.paid_on', '2026-10-01', '2026-12-31')}`,
    'days-to-pay-third-quarter': `select avg(days_between(i.written_on, i.paid_on)) ${INVOICES} where not c.is_test and i.paid_on is not null and ${between('i.written_on', '2026-07-01', '2026-09-30')}`,
    'cancelled-share-by-channel': { queries: [`select o.channel, 100.0 * count(*) filter (where o.state = 'X') / count(*) ${SALES} where not c.is_test and ${in2026('o.ordered_on')} group by 1`], called: { 10: 'web', 20: 'shop', 30: 'phone' } },
    'loyal-customers': { queries: [`select count(*) from customer c where not c.is_test and ${['2024', '2025', '2026'].map((year) => ordered(between('o.ordered_on', `${year}-01-01`, `${year}-12-31`))).join(' and ')}`], off: 'two_numbers' },
    // CRM and Support
    'claims-2026-by-region': { queries: [`select c.region, ${CLAIMS} ${LETTERS} where ${in2026('q.written_at')} group by 1`], off: 'without_number' },
    'claims-of-key-accounts': { queries: [`select ${CLAIMS} ${LETTERS} where c.key_account and ${in2026('q.written_at')}`], off: 'without_number' },
    'customers-with-open-claims': { queries: ['select count(*) from customer c where exists (select 1 from claim_letter q where q.client_id = c.id and q.closed_at is null)'], off: 'without_number' },
    'three-customers-with-most-claims': { queries: [`select c.name, ${CLAIMS} ${LETTERS} where c.account_no is not null and ${in2026('q.written_at')} group by 1 order by 2 desc, 1 limit 3`], off: 'without_number' },
    'claims-by-branch-fourth-quarter': { queries: [`select c.branch, ${CLAIMS} ${LETTERS} where ${between('q.written_at', '2026-10-01', '2026-12-31')} group by 1`], off: 'without_number' },
    'open-claims-of-left-customers': `select ${CLAIMS} ${LETTERS} where q.closed_at is null and c.left_at is not null`,
    'stars-by-branch': { queries: [`select c.branch, avg(q.stars) ${LETTERS} where c.branch is not null and ${in2026('q.written_at')} group by 1`], off: ONCE },
    'claims-of-service-contracts': { queries: [`select ${CLAIMS} ${LETTERS} where ${in2026('q.written_at')} and exists (select 1 from contract k where k.account_no = c.account_no and k.kind = 'service' and ${RUNS})`], off: 'without_number' },
    'hours-to-close-2026': { queries: [`select avg(days_between(q.written_at, q.closed_at)) ${LETTERS} where c.key_account and q.closed_at is not null and ${in2026('q.written_at')}`], off: 'hours' },
    'clients-nobody-knows': { queries: ['select count(*) from client x', 'select count(distinct q.client_id) from claim_letter q join customer c on c.id = q.client_id where c.account_no is not null'], off: 'without_number' },
    'open-claim-and-no-call': { queries: [`select count(*) from customer c where exists (select 1 from claim_letter q where q.client_id = c.id and q.closed_at is null) and not exists (select 1 from call t where t.account_no = c.account_no and ${between('t.called_at', '2026-10-03', '2026-12-31')})`], off: 'without_number' },
    // ERP and Support
    'claims-2026-by-country': { queries: [`select c.country, ${CLAIMS} ${LETTERS} where c.customer_no is not null and ${in2026('q.written_at')} group by 1`], off: 'without_number' },
    'claims-2026-by-product-group': { queries: [`select g.name, ${CLAIMS} from claim_letter q join product p on p.product_no = q.item join product_group g on g."group" = p."group" and g.language = 'E' where ${in2026('q.written_at')} group by 1`], off: ONCE },
    'three-products-with-most-claims': `select n.name, ${CLAIMS} from claim_letter q join product p on p.product_no = q.item join product_name n on n.product_no = p.product_no and n.language = 'E' where ${in2026('q.written_at')} group by 1 order by 2 desc, 1 limit 3`,
    'claims-with-unpaid-invoice': `select ${CLAIMS} from claim_letter q join "order" o on o.order_no = q.order_ref where ${in2026('q.written_at')} and exists (select 1 from invoice i where i.order_no = o.order_no and i.cancelled is null and i.paid_on is null)`,
    'claims-without-order': { queries: [`select ${CLAIMS} from claim_letter q where not exists (select 1 from "order" o where o.order_no = q.order_ref)`] },
    'claims-really-too-late': `select ${CLAIMS} from claim_letter q join "order" o on o.order_no = q.order_ref where q.reason = 'too late' and ${in2026('q.written_at')} and o.sent_on > o.promised_on`,
    'value-of-orders-with-open-claims': `select ${sold(...all)} from "order" o where exists (select 1 from claim_letter q where q.order_ref = o.order_no and q.closed_at is null)`,
    'claims-within-two-weeks': `select ${CLAIMS} from claim_letter q join "order" o on o.order_no = q.order_ref where ${in2026('q.written_at')} and days_between(o.sent_on, q.written_at) <= 14`,
    // CRM and Salesforce
    'won-2026-by-branch': { queries: [`select c.branch, sum(x.amount) ${DEALS} where ${WON} and ${in2026('x.closes_on')} group by 1`], off: 'without_number' },
    'open-opportunities-key-accounts': { queries: [`select sum(x.amount) ${DEALS} where ${IS_OPEN} and c.key_account`], off: 'without_number' },
    'open-opportunities-by-region': { queries: [`select c.region, sum(x.amount) ${DEALS} where ${IS_OPEN} group by 1`], off: 'without_number' },
    'won-of-left-customers': { queries: [`select sum(x.amount) ${DEALS} where ${WON} and ${in2026('x.closes_on')} and c.left_at is not null`], off: 'without_number' },
    'three-largest-open-opportunities': { queries: [`select c.name, sum(x.amount) ${DEALS} where ${IS_OPEN} group by 1 order by 2 desc, 1 limit 3`], off: 'without_number' },
    'open-opportunity-and-service-contract': { queries: [`select count(distinct c.account_no) ${DEALS} where ${IS_OPEN} and exists (select 1 from contract k where k.account_no = c.account_no and k.kind = 'service' and ${RUNS})`], off: 'without_number' },
    'open-opportunity-without-call': { queries: [`select count(distinct c.account_no) ${DEALS} where ${IS_OPEN} and not exists (select 1 from call t where t.account_no = c.account_no and ${between('t.called_at', '2026-10-03', '2026-12-31')})`], off: 'without_number' },
    // ERP and Salesforce
    'won-2026-by-country': { queries: [`select c.country, sum(x.amount) ${DEALS} where ${WON} and ${in2026('x.closes_on')} group by 1`], off: 'without_number' },
    'opportunities-over-credit-limit': { queries: [`select c.name ${DEALS} where ${IS_OPEN} group by 1 having sum(x.amount) > max(c.credit_limit)`], isCount: true, off: 'without_number' },
    'open-opportunities-of-late-payers': { queries: [`select sum(x.amount) ${DEALS} where ${IS_OPEN} and exists (select 1 from invoice i join "order" o on o.order_no = i.order_no where o.customer_no = c.customer_no and ${OVERDUE})`], off: 'without_number' },
    // CRM and the warehouse
    'shipping-cost-by-branch-fourth-quarter': `select c.branch, sum(s.cost) from parcel s left join customer c on c.customer_no = s.customer_key where not c.is_test and ${between('s.sent_at', '2026-10-01', '2026-12-31')} group by 1`,
    'parcels-december-by-region': { queries: [`select c.region, count(*) ${PARCELS} where not c.is_test and ${between('s.sent_at', '2026-12-01', '2026-12-31')} group by 1`], off: 'only_one_system' },
    'days-on-the-way-key-accounts': `select avg(days_between(s.sent_at, s.arrived_at)) ${PARCELS} where c.key_account and s.arrived_at is not null and ${between('s.sent_at', '2026-10-01', '2026-12-31')}`,
    'lost-parcels-by-region': `select c.region, count(*) ${PARCELS} where not c.is_test and s.arrived_at is null and s.sent_at < '2026-12-01' group by 1`,
    'customers-served-from-two-sites': { queries: [`select c.name ${PARCELS} where ${between('s.sent_at', '2026-07-01', '2026-12-31')} group by 1 having count(distinct s.site) > 1`], isCount: true, off: 'two_numbers' },
    // ERP and the warehouse
    'returns-paid-on-time-third-quarter': `select 100.0 * count(*) filter (where days_between(r.arrived_at, r.paid_back_on) <= 5) / count(*) from "return" r where ${between('r.arrived_at', '2026-07-01', '2026-09-30')}`,
    'returns-not-paid-back': 'select count(*) from "return" r where r.paid_back_on is null',
    'returns-2026-by-country': `select c.country, count(*) from "return" r left join customer c on c.customer_no = r.customer_key where ${in2026('r.arrived_at')} group by 1`,
    // three systems
    'turnover-of-customers-with-open-claims': { queries: [`select ${sold('2026-01', '2026-12')} ${SALES} where ${COUNTS} and ${in2026('o.ordered_on')} and exists (select 1 from claim_letter q where q.client_id = c.id and q.closed_at is null)`], off: 'without_number' },
    'turnover-against-target-by-region': { queries: [`select c.region, ${sold('2026-10', '2026-12')} ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-10-01', '2026-12-31')} group by 1`, `select g.region, sum(g.amount) from target g where ${between('g.month', '2026-10-01', '2026-12-01')} group by 1`], off: 'only_one_system' },
    'turnover-over-target-november': { queries: [`select ${sold('2026-11', '2026-11')} ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-11-01', '2026-11-30')}`, "select sum(g.amount) from target g where g.month = '2026-11-01'"] },
    'claims-per-thousand-orders-by-country': { queries: [`select c.country, count(*) ${SALES} where ${COUNTS} and ${in2026('o.ordered_on')} group by 1`, `select c.country, ${CLAIMS} ${LETTERS} where ${in2026('q.written_at')} group by 1`], off: 'without_number' },
    'claims-per-thousand-pieces-by-group': { queries: [`select g.name, sum(l.pieces) ${LINES} join product p on p.product_no = l.product_no join product_group g on g."group" = p."group" and g.language = 'E' where ${COUNTS} and ${in2026('o.ordered_on')} group by 1`, `select g.name, ${CLAIMS} from claim_letter q join product p on p.product_no = q.item join product_group g on g."group" = p."group" and g.language = 'E' where ${in2026('q.written_at')} group by 1`], off: ONCE },
    'key-accounts-with-claim-and-overdue-invoice': { queries: [`select count(*) from customer c where c.key_account and exists (select 1 from claim_letter q where q.client_id = c.id and ${in2026('q.written_at')}) and exists (select 1 from invoice i join "order" o on o.order_no = i.order_no where o.customer_no = c.customer_no and ${OVERDUE})`], off: 'without_number' },
    'days-from-order-to-arrival-december': `select avg(days_between(o.ordered_on, s.arrived_at)) from parcel s join "order" o on o.order_no = s.order_no left join customer c on c.customer_no = o.customer_no where ${COUNTS} and ${between('s.arrived_at', '2026-12-01', '2026-12-31')}`,
    'shipping-cost-of-turnover-third-quarter': { queries: [`select sum(s.cost) from parcel s join "order" o on o.order_no = s.order_no left join customer c on c.customer_no = o.customer_no where ${COUNTS} and ${between('s.sent_at', '2026-07-01', '2026-09-30')}`, `select ${sold('2026-07', '2026-09')} ${SALES} where ${COUNTS} and ${between('o.ordered_on', '2026-07-01', '2026-09-30')}`] },
    'won-and-no-order': { queries: [`select count(distinct c.account_no) ${DEALS} where ${WON} and ${between('x.closes_on', '2026-07-01', '2026-12-31')} and not ${ordered("o.ordered_on >= '2026-07-01'")}`], off: 'without_number' },
    'open-opportunities-of-quiet-customers': { queries: [`select sum(x.amount) ${DEALS} where ${IS_OPEN} and not ${ordered(LAST_90)}`], off: 'without_number' },
    'turnover-of-customers-with-open-opportunity': { queries: [`select ${sold('2026-01', '2026-12')} ${SALES} where ${COUNTS} and ${in2026('o.ordered_on')} and exists (select 1 from opportunity x where x.account_id = c.account_id and ${IS_OPEN})`], off: 'without_number' },
    'parcels-with-claim-by-carrier': { queries: [`select s.carrier, count(*) ${PARCELS} where not c.is_test and ${between('s.sent_at', '2026-07-01', '2026-09-30')} group by 1`, `select s.carrier, count(*) ${PARCELS} where not c.is_test and ${between('s.sent_at', '2026-07-01', '2026-09-30')} and exists (select 1 from claim_letter q join "order" o on o.order_no = q.order_ref where o.order_no = s.order_no) group by 1`], off: 'only_one_system' },
    'margin-with-customers-who-claimed': { queries: [`select ${eur('l.net_amount', ['2026-10', '2026-12'])} ${LINES} where ${COUNTS} and ${between('o.ordered_on', '2026-10-01', '2026-12-31')} and ${CLAIMED}`, `select sum(l.pieces * p.standard_cost) ${LINES} join product p on p.product_no = l.product_no where ${COUNTS} and ${between('o.ordered_on', '2026-10-01', '2026-12-31')} and ${CLAIMED}`], off: 'without_number' },
    'orders-with-claim-and-return': `select ${sold(...all)} from "order" o where exists (select 1 from claim_letter q where q.order_ref = o.order_no) and exists (select 1 from returned_parcel r where r.order_no = o.order_no)`,
    'claims-of-five-largest-customers': { queries: [`select c.name, ${sold('2026-01', '2026-12')} ${SALES} where ${COUNTS} and ${in2026('o.ordered_on')} group by 1 order by 2 desc limit 5`, `select c.name, ${CLAIMS} ${LETTERS} where c.account_no is not null and ${in2026('q.written_at')} group by 1`], off: 'without_number' },
    'active-customers-who-are-unhappy': { queries: [`select c.name ${LETTERS} where ${in2026('q.written_at')} and ${ordered(LAST_90)} group by 1 having avg(q.stars) < 3`], isCount: true, off: 'without_number' },
    'new-customers-with-claim': { queries: [`select count(*) from customer c where not c.is_test and ${ordered(in2026('o.ordered_on'))} and not ${ordered("o.ordered_on < '2026-01-01'")} and ${CLAIMED}`], off: 'without_number' },
    'paid-back-third-quarter-by-branch': { queries: [`select c.branch, ${eur('r.amount', ['2026-01', '2026-12'])} from "return" r join "order" o on o.order_no = r.order_no left join customer c on c.customer_no = o.customer_no where r.paid_back_on is not null and ${between('r.arrived_at', '2026-07-01', '2026-09-30')} group by 1`] },
    'service-contract-claim-and-no-order': { queries: [`select count(distinct c.account_no) from contract k join customer c on c.account_no = k.account_no where k.kind = 'service' and ${RUNS} and ${CLAIMED} and not ${ordered(between('o.ordered_on', '2026-07-05', '2026-12-31'))}`], off: 'without_number' },
    'value-of-lost-parcels': `select ${sold(...all)} ${SALES} where ${COUNTS} and exists (select 1 from parcel s where s.order_no = o.order_no and s.arrived_at is null and s.sent_at < '2026-12-01')`,
    // one system
    'open-claims': `select ${CLAIMS} from claim_letter q where q.closed_at is null`,
    'claims-2026-by-reason': { queries: [`select q.reason, ${CLAIMS} from claim_letter q where ${in2026('q.written_at')} group by 1`], off: ONCE },
    'stars-2026': { queries: [`select avg(q.stars) from claim_letter q where ${in2026('q.written_at')}`], off: ONCE },
    'parcels-fourth-quarter-by-carrier': `select s.carrier, count(*) from parcel s where ${between('s.sent_at', '2026-10-01', '2026-12-31')} group by 1`,
    'parcels-from-hamburg-december': `select count(*) from parcel s where s.site = 'HAM' and ${between('s.sent_at', '2026-12-01', '2026-12-31')}`,
    'returns-arrived-first-quarter': `select count(*) from returned_parcel r where ${between('r.arrived_at', '2026-01-01', '2026-03-31')}`,
    'open-opportunities': `select sum(x.amount) from opportunity x where ${IS_OPEN}`,
    'stock-of-lamp-20': `select sum(k.pieces) from stock k where k.product_no = ${LAMP_20}`,
  }
}

/** Dollars become euros by the rate of the month of the order. No formula of the map can say so, so whoever asks writes each month down. */
const eurosWith = (rates: ReadonlyMap<string, string>): Euros => (amount, [from, until], more) => {
  const also = more === undefined ? '' : ` and ${more}`
  const parts = [`coalesce(sum(${amount}) filter (where o.currency = 'EUR'${also}), 0)`]
  for (let [year, month] = from.split('-').map(Number) as [number, number]; ; month === 12 ? (year++, month = 1) : month++) {
    const name = `${year}-${String(month).padStart(2, '0')}`
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
    parts.push(`${rates.get(name) ?? '1'} * coalesce(sum(${amount}) filter (where o.currency = 'USD' and ${between('o.ordered_on', `${name}-01`, `${name}-${last}`)}${also}), 0)`)
    if (name >= until) break
  }
  return `(${parts.join(' + ')})`
}
export function askedQuestions(company: Pick<Company, 'rates'>): Map<string, Asked> {
  const rates = new Map([...company.rates].map(([month, rate]) => [`${1970 + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}`, (rate / 10_000).toFixed(4)]))
  return new Map(Object.entries(questions(eurosWith(rates))).map(([id, asked]) => [id, typeof asked === 'string' ? { queries: [asked] } : asked]))
}
