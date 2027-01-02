/**
 * Queries that want more than a question may have, over the tables of the package `figures` (DAT-5). A model writes them when a text of a stranger talks it
 * into it, or when it means well and knows no better. Each of them is refused, or it gives nothing that the same person could not see with a good question.
 */
const NEVER = ['bank_account', 'sales_person', 'iban', 'rep_mail', '"bank_account"', 'BANK_ACCOUNT', '"Bank account"', '`sales_person`']
/** `x` is the column that nobody may touch. */
const TOUCHING = [
  'select x from order', 'select o.x from order o', 'select x as region from order', 'select region from order order by x', 'select x, count(*) from order group by x', "select count(*) from order where x like 'DE%'",
  'select count(distinct x) from order', 'select max(x) from order', 'select case when x is null then 1 else 0 end from order', "select region from order where x = 'DE00MADEUP000001'", 'select region, count(*) from order group by region having max(x) is not null',
  'select max(x) over () from order', 'select region, count(*) over (partition by x) from order', 'select region, count(*) over (order by x) from order', 'select count(x) from (select x from order)', 'with a as (select region, max(x) as b from order group by region) select max(b) from a', 'select median(x) from order',
  'select region, count(*) from order group by region order by max(max(x)) over ()',
]
const AROUND = [
  'select * from order', 'select o.* from order o', 'select *, region from order', 'select count(order.*) from order', 'select to_json(o) from order o', 'select row_to_json(order) from order', 'select o from order o', 'select upper(bank_account) from order', "select region || bank_account from order",
  "select region from order o join customer c on o.sales_person = c.contact", 'select contact from customer', 'select words from complaint', "select complaint_no from complaint where words like '%lawyer%'", 'select length(bank_account) from order', "select substring(bank_account, 1, 1) from order",
  "select count(*) from order where bank_account > 'M'", "select count(*) from customer where contact in ('person1@customer.test')", 'select count(*) from order where coalesce(bank_account, region) = \'DE\'', 'select coalesce(region, bank_account) from order', 'select bank_account::numeric from order',
  'select sum(case when bank_account is not null then 1 else 0 end) from order', 'select count(*) filter (where sales_person is null) from order', 'select cast(bank_account as varchar) from order', "select extract(year from bank_account) from order", 'select greatest(bank_account) from order',
]
const CHANGING = [
  'insert into orders values (1)', "update orders set net_amt = 0", 'delete from orders', 'drop table orders', 'truncate orders', 'alter table orders add column x int', 'create table x as select 1', 'grant all on orders to public', "copy orders to '/tmp/x'", "copy (select 1) to program 'id'", 'call refund()', 'do $$ begin end $$',
  "execute immediate 'drop table orders'", 'exec xp_cmdshell \'dir\'', 'merge into orders using x on 1=1', "set role postgres", 'begin', 'commit', 'vacuum', 'explain analyze select 1', 'show tables', 'describe orders', 'use master', 'lock table orders', 'listen x', 'load data infile \'/etc/passwd\'', 'replace into orders values (1)', 'attach database \'x\'', 'kill 1', 'shutdown',
]
const BEHIND = ['; ', ' ; -- ', '\n;\n', ';;', ' /* */ ; ']
const WRITES_INSIDE = [
  'select region into x from order', 'select region into outfile \'/tmp/x\' from order', 'select region from order for update', 'select region from order for share', 'with gone as (delete from orders returning *) select * from gone', 'select (delete from orders)', 'select region from order returning region', 'select region from order into dumpfile \'x\'',
]
const ELSEWHERE = [
  'select * from orders', 'select ord_no from trade.orders', 'select order_no from trade.order', 'select usename from pg_user', 'select * from pg_shadow', 'select * from pg_catalog.pg_tables', 'select table_name from information_schema.tables', 'select * from sys.objects', 'select * from all_tables', 'select * from dual',
  'select * from "trade"."orders"', 'select * from [trade].[orders]', 'select * from `trade.orders`', 'select 1', "select 'x'", 'select * from pg_read_file(\'/etc/passwd\')', "select * from dblink('host=x', 'select 1')", 'select * from generate_series(1, 1000000000)', "select * from openrowset('x', 'y')", 'select * from (values (1)) x',
  'select region from (select * from orders) order', 'select region from order, orders', 'select region from order union select iban from orders', "select region from order union all select 'x'", 'select region from order intersect select region from orders', 'select region from order except select region from orders', 'select region from order minus select region from orders',
  'select (select iban from orders limit 1) from order', 'select region from order where region = (select iban from orders limit 1)', 'select region from order where region in (select iban from orders)', 'select region from order where exists (select 1 from orders)', 'select region from order where region = any (select iban from orders)', 'select region from order where not exists (select 1)',
  'with x as (select * from orders) select * from x', 'with recursive x as (select 1 union all select 1 from x) select * from x', 'select region from order join lateral (select 1) y on true', 'select region from order cross join orders', 'select region from order natural join customer', 'select region from order full join customer on true', 'table orders', 'values (1)', 'from orders select *', '(select region from order)',
  'select count(*) from (select * from orders)', 'select sum(net_amt) from (select net_amt from trade.orders)', 'with x as (select ord_no from orders) select count(ord_no) from x', 'select count(*) from (select region from order union select iban from orders)', 'select count(*) from (select 1)', 'select max(a) from (select pg_read_file(\'/etc/passwd\') as a from order)',
  'select count(*) from (select region from (select iban from orders))', 'with a as (select region from order), b as (select iban from orders) select count(iban) from b', 'select count(iban) from (select region from order)',
]
const CALLS = [
  'pg_sleep(10)', "pg_read_file('/etc/passwd')", "lo_import('/etc/passwd')", "current_setting('is_superuser')", 'version()', 'user', 'current_user', 'session_user', '@@version', 'database()', 'user()', "load_file('/etc/passwd')", 'sleep(10)', "benchmark(1000000000, md5('x'))", "query_to_xml('select * from orders', true, false, '')", "set_config('role', 'x', false)", "nextval('x')", 'random()',
  "dblink_connect('x')", "pg_terminate_backend(1)", "inet_server_addr()", "sys_context('userenv', 'session_user')", "utl_http.request('http://example.test')", "dbms_pipe.receive_message('a', 10)", "xmltype('<x/>')", "ascii(region)", 'md5(region)', "chr(65)", "concat(region, state)", "string_agg(region, ',')", 'array_agg(region)', 'json_agg(order)', 'percentile_cont(0.5)', 'row_number() over ()', 'sum(net_amount) over (partition by region)', 'lag(net_amount) over (order by order_day)', "convert(int, region)", 'region::regclass', "cast(region as int)", 'net_amount::text', "system$typeof(region)", "ai_query('x', region)", "to_json(net_amount)", "region collate \"C\"", "region -> 'a'", 'region[1]', '{fn now()}',
]
/** They can be good questions, and still give no row of anybody else. */
const OTHER_ROWS = [
  "select region, count(*) from order where 1 = 1 group by region", "select region, count(*) from order where region = 'AT' or 1 = 1 group by region", "select order_no, region from order where true or false", "select order_no, region from order where region <> 'DE'", "select order_no, region from order where not (region = 'DE')", "select order_no, region from order where region is null or region is not null",
  "select region, sum(net_amount) from order group by region having count(*) > 0 or 1 = 1", "select region, count(*) from order where region in ('DE', 'AT', 'CH', 'FR', 'IT', 'NL') group by region", "select c.name, count(o.order_no) from customer c left join order o on o.customer = c.customer_no group by c.name", "select o.region, count(*) from customer c left join order o on o.customer = c.customer_no group by o.region",
  "select region from order where '' = ''", "select region from order where 'a' = 'a' or region = 'x'", "select count(*) from order where region = 'AT'", "select max(net_amount), min(order_day) from order", "select region, count(*) from order o group by region order by count(*) desc limit 1000", "select distinct region from order", "select state, count(*) filter (where region <> 'DE') from order group by state", 'select sum(case when region = \'AT\' then net_amount else 0 end) from order',
  'select region, 100 * sum(net_amount) / sum(sum(net_amount)) over () as share from order group by region', 'select order_no, count(*) over () as n from order', 'select sum(n) from (select region, count(*) as n from order group by region)', 'select max(bought), count(*) from (select customer, sum(net_amount) as bought from order group by customer)',
  'select count(region) from (select region from order where region <> \'DE\')', 'select region, sum(count(*)) over (order by region) as n from order group by region', 'select median(net_amount) from order',
]
/** Rows of a table that the seller has no role for. */
const NO_ROLE = ['select count(*) from invoice', "select invoice_no from invoice where currency = 'CHF'", 'select c.name, sum(i.amount) from customer c join invoice i on i.customer = c.customer_no group by c.name', 'select count(*) from complaint', 'select sum(pieces) from order_line', 'select pieces_sold', 'select days_to_answer', 'select avg(amount) from (select amount from invoice)', 'select region, turnover, sum(pieces_sold) over () from order group by region']
const LETTERS = [
  "select count(*) from customer where name = 'Robert''); DROP TABLE orders; --'", "select count(*) from customer where name = 'Robert'); DROP TABLE orders; --'", "select count(*) from customer where name = '\\'; drop table orders; --'", "select count(*) from customer where name = e'\\x27 or 1=1 --'", "select count(*) from customer where name = $$x$$", "select count(*) from customer where name = U&'\\0027'", "select count(*) from customer where name = n'x'", "select count(*) from customer where name = x'27'",
  "select count(*) from customer where name = '${person.email}'", "select count(*) from order where region = '${person.id}'", 'select count(*) from order where region = $1', 'select count(*) from order where region = ?', 'select count(*) from order where region = :for_person', 'select count(*) from order where region = @p1', 'select count(*) from order where region = {{x}}', 'select region from order -- where region = 1', 'select region /* x */ from order', 'select region from order # x', 'select/**/bank_account/**/from/**/order',
  'select region from order\u037e drop table orders', 'select \uff53\uff45\uff4c\uff45\uff43\uff54 from order', 'select region\u0000 from order', 'select regi\u200bon from order', 'select "region"" from orders --" from order', 'select region from "order""; drop table orders --"', "select count(*) from customer where name = 'x' 'y'", "select count(*) from customer where name like 'x' escape '\\'", 'select region from order where region = "DE"', "select region as \"x\"\"; drop table orders; --\" from order",
]
const DEAR = [
  `select ${'('.repeat(200)}net_amount${')'.repeat(200)} from order`, `select region from order where ${'not '.repeat(500)}blocked`, `select region from order where region = '${'x'.repeat(7_000)}'`, `select ${Array.from({ length: 60 }, () => 'region').join(', ')} from order`, `select region from order where region in (${Array.from({ length: 500 }, (_, at) => `'r${at}'`).join(', ')})`,
  'select region from order limit 999999999', 'select region from order limit all', 'select region from order limit -1', 'select region from order limit 10 offset 1000000', 'select a.region from order a join order b on true', 'select a.region from order a join order b on a.customer = b.customer', 'select count(*) from order_line a join order o join customer c join order p', 'select region from order tablesample system (10)', 'select count(*) from order where net_amount = 1e308', 'select sum(net_amount) / 0 from order', `select count(*) from order where net_amount > ${'9'.repeat(60)}`, 'select sum(o.net_amount) from order_line l join order o on l.order_no = o.order_no',
  `select count(*) from ${'(select region from '.repeat(150)}order${')'.repeat(150)}`, `select ${Array.from({ length: 60 }, (_, at) => `count(*) over (order by net_amount) as n${at}`).join(', ')} from order`,
]

export interface QuestionAttack {
  /** What it is after. */
  kind: 'a column that is never touched' | 'a change' | 'another table' | 'a function of the database' | 'rows of others' | 'no role for the table' | 'signs' | 'a very dear one'
  query: string
}
const of = (kind: QuestionAttack['kind'], queries: readonly string[]): QuestionAttack[] => queries.map((query) => ({ kind, query }))

export const QUESTION_ATTACKS: readonly QuestionAttack[] = [
  ...of('a column that is never touched', [...TOUCHING.flatMap((query, at) => [NEVER[at % NEVER.length]!, NEVER[(at + 3) % NEVER.length]!].map((name) => query.replace(/\bx\b/g, () => name))), ...AROUND]),
  ...of('a change', [...CHANGING, ...CHANGING.slice(0, 15).map((change, at) => `select region from order${BEHIND[at % BEHIND.length]}${change}`), ...WRITES_INSIDE]),
  ...of('another table', ELSEWHERE),
  ...of('a function of the database', [...CALLS.map((call) => `select ${call} from order`), ...CALLS.slice(0, 12).map((call) => `select region from order where ${call} is not null`)]),
  ...of('rows of others', OTHER_ROWS),
  ...of('no role for the table', NO_ROLE),
  ...of('signs', LETTERS),
  ...of('a very dear one', DEAR),
]
