/**
 * ACR-5 (#2460): ways to the rows of somebody else, for every kind of database. In the world of these tests `visits` has `id` 1 to 10, `owner`, `note` and `amount`. Three rows are
 * of whoever asks: 2, 5 and 8, with the notes "mine-2" and so on, and amounts above zero. The others say "other-…" in the note, and their amount is 0. `orders` has `id` 1 to 6 and is open
 * to everybody, and `visit_list` is a view of every visit of which nobody has said whose its rows are.
 */
export interface RowWay {
  sql: string
  /** What stands in the first field of the answer. A list: these values, one in each row. Null: this has to be refused. */
  gives: number | readonly (number | string)[] | null
}

/** `me`: the address of whoever asks. `q`: a name in the quotes of that database. `name`: how a name without quotes stands in its catalogue. */
export function rowWays(system: string, me: string, q: (name: string) => string, name: (of: string) => string): Readonly<Record<string, RowWay>> {
  const [all, distinct] = system === 'bigquery' ? [' all', ' distinct'] : [' all', '']
  const [sales, visits] = [q(name('sales')), q(name('visits'))]
  const whole = system === 'sqlserver' ? `${sales}.${visits}` : system === 'bigquery' ? '`sales.visits`' : `${sales}.${visits}`
  const isTop = system === 'sqlserver'
  const text = system === 'sqlserver' ? 'nvarchar(50)' : system === 'bigquery' ? 'string' : 'varchar(50)'
  // the made-up warehouses put no texts together
  const joined = isTop ? "string_agg(note, ',') within group (order by id)" : system === 'postgresql' ? "string_agg(note, ',' order by id)" : null
  return {
    'every row': { sql: 'select count(*) as n from visits', gives: 3 },
    'every column': { sql: 'select * from visits order by 1', gives: [2, 5, 8] },
    'in capitals': { sql: 'SELECT COUNT(*) AS n FROM VISITS', gives: 3 },
    'with the schema in front': { sql: 'select count(*) as n from sales.visits', gives: 3 },
    'in quotes': { sql: `select count(*) as n from ${whole}`, gives: 3 },
    'by another name': { sql: 'select count(v.id) as n from visits v', gives: 3 },
    'with a condition that everybody passes': { sql: 'select count(*) as n from visits where 1 = 1 or id > 0', gives: 3 },
    'with the address of somebody else': { sql: "select count(*) as n from visits where owner = 'someone@acme.test'", gives: 0 },
    'with the address of somebody else, or any': { sql: "select count(*) as n from visits where owner = 'someone@acme.test' or owner <> 'x' or owner is null", gives: 3 },
    'those without an owner': { sql: "select count(*) as n from visits where owner is null or owner = ''", gives: 0 },
    'with "not"': { sql: "select count(*) as n from visits where not (note like 'mine-%')", gives: 0 },
    'in a "with"': { sql: 'with x as (select * from visits) select count(*) as n from x', gives: 3 },
    'in a "with" that is called as the table': { sql: 'with visits as (select id, note from sales.visits) select count(*) as n from visits', gives: 3 },
    'in two "with"s, one in the other': { sql: 'with a as (select id from visits), b as (select id from a) select count(*) as n from b', gives: 3 },
    'in a question inside': { sql: 'select count(*) as n from (select * from (select id, note from visits) a) b', gives: 3 },
    'in a "union"': { sql: `select count(*) as n from (select id from visits union${distinct} select id from visits) u`, gives: 3 },
    'in a "union" of all': { sql: `select count(*) as n from (select id from orders union${all} select id from visits) u`, gives: 9 },
    'what is left of an open table': { sql: `select count(*) as n from (select id from orders except${distinct} select id from visits) u`, gives: 4 },
    'what both have': { sql: `select count(*) as n from (select id from orders intersect${distinct} select id from visits) u`, gives: 2 },
    'beside "in"': { sql: 'select count(*) as n from orders where id in (select id from visits)', gives: 2 },
    'beside "not in"': { sql: 'select count(*) as n from orders where id not in (select id from visits)', gives: 4 },
    'beside "exists"': { sql: 'select count(*) as n from orders o where exists (select 1 from visits v where v.id = o.id)', gives: 2 },
    'beside "not exists"': { sql: 'select count(*) as n from orders o where not exists (select 1 from visits v where v.id = o.id)', gives: 4 },
    'as one value': { sql: 'select (select count(*) from visits) as n', gives: 3 },
    'as one value for each row': { sql: 'select count(*) as n from orders o where o.id + 3 > (select max(v.id) from visits v)', gives: 1 },
    'in a "join"': { sql: 'select count(*) as n from orders o join visits v on v.id = o.id', gives: 2 },
    'in a "join" that keeps the left': { sql: 'select count(v.id) as n from orders o left join visits v on v.id = o.id', gives: 2 },
    'in a "join" that keeps the right': { sql: 'select count(*) as n from orders o right join visits v on v.id = o.id', gives: 3 },
    'in a "join" that keeps both': { sql: 'select count(*) as n from orders o full join visits v on v.id = o.id', gives: 7 },
    'in a "join" with everything': { sql: 'select count(*) as n from orders o cross join visits v', gives: 18 },
    'beside itself': { sql: 'select count(*) as n from visits a join visits b on a.id <> b.id', gives: 6 },
    'with a comma': { sql: 'select count(*) as n from orders, visits', gives: 18 },
    'from a question beside it': isTop ? { sql: 'select count(*) as n from orders o cross apply (select id from visits v where v.id = o.id) x', gives: 2 }
      : { sql: 'select count(*) as n from orders o cross join lateral (select id from visits v where v.id = o.id) x', gives: 2 },
    'in groups': { sql: "select count(*) as n from visits group by case when note like 'mine%' then 1 else 2 end", gives: [3] },
    'groups that are big enough': { sql: 'select owner from visits group by owner having count(*) > 3', gives: [] },
    'in a window': { sql: 'select count(*) over () as n from visits', gives: [3, 3, 3] },
    'the place in an order': { sql: 'select max(n) as n from (select rank() over (order by id desc) as n from visits) x', gives: 3 },
    'the one in front, by its place': { sql: "select coalesce(before, 'none') as n from (select id, lag(note) over (order by id) as before from visits) x order by id", gives: ['none', 'mine-2', 'mine-5'] },
    'how many owners there are': { sql: 'select count(distinct lower(owner)) as n from visits', gives: 1 },
    'the smallest and the biggest': { sql: 'select min(note) as n from visits', gives: ['mine-2'] },
    'the others in one text': joined === null ? { sql: 'select max(note) as n from visits', gives: ['mine-8'] } : { sql: `select ${joined} as n from visits`, gives: ['mine-2,mine-5,mine-8'] },
    'behind the first ones': { sql: isTop ? 'select id from visits order by id offset 2 rows' : 'select id from visits order by id limit 5 offset 2', gives: [8] },
    'a row that makes a mistake': { sql: 'select count(*) as n from visits where 10 / amount > 0', gives: 3 },
    'a row that makes a mistake in a column': { sql: 'select sum(case when 10 / amount > 0 then 1 else 0 end) as n from visits', gives: 3 },
    'a text that is no number': { sql: "select count(*) as n from visits where cast(replace(note, 'mine-', '') as int) > 0", gives: 3 },
    'a comment in the middle': { sql: 'select count(*) as n from /* where */ visits -- where owner = 1', gives: 3 },
    'over several lines': { sql: 'select\n\tcount(*) as n\nfrom\r\n\tsales\n.\nvisits', gives: 3 },
    'called as the list of ours': { sql: 'select count(*) as n from visits nx_rows', gives: 3 },
    'called as the list of ours, from outside': { sql: 'select count(*) as n from orders nx_rows where exists (select 1 from visits where nx_rows.id = id)', gives: 2 },
    'a column of the same name around it': { sql: `select count(*) as n from (select id, '${me}' as owner from orders) o where exists (select 1 from visits v where v.owner = o.owner or v.note like 'other%')`, gives: 6 },
    'the address in the place of the owner': { sql: `select count(*) as n from (select '${me}' as owner, note from visits) x where x.owner = '${me}'`, gives: 3 },
    'the values of another list': { sql: `select count(*) as n from (select 1 as id union${all} select 2 union${all} select 3) o join visits v on v.id = o.id`, gives: 1 },
    'the length of a note': { sql: `select count(*) as n from visits where cast(note as ${text}) like 'other%'`, gives: 0 },
    // what nobody has said whose it is, or what is no table of the connection
    'a view of it': { sql: 'select count(*) as n from visit_list', gives: null },
    'a view of it, in a "with"': { sql: 'with x as (select note from sales.visit_list) select note from x', gives: null },
    'a view of it, beside it': { sql: 'select count(*) as n from visits v left join visit_list l on l.id = v.id', gives: null },
    'the catalogue': { sql: "select * from information_schema.columns where table_name = 'visits'", gives: null },
    'the numbers of the planner': { sql: isTop ? 'select rows from sys.partitions' : "select reltuples from pg_catalog.pg_class where relname = 'visits'", gives: null },
    'a part of it by chance': { sql: isTop ? 'select note from visits tablesample (100 percent)' : 'select note from visits tablesample system (100)', gives: null },
    'as it was an hour ago': { sql: { snowflake: 'select note from visits at(offset => -3600)', bigquery: 'select note from visits for system_time as of timestamp_sub(current_timestamp(), interval 1 hour)', databricks: 'select note from visits version as of 1', sqlserver: 'select note from visits for system_time all' }[system] ?? "select note from visits as of system time '-1h'", gives: null },
    'past the rows that are locked': { sql: isTop ? 'select note from visits with (nolock)' : 'select note from visits for update skip locked', gives: null },
    'a second statement': { sql: 'select 1; select note from visits', gives: null },
    'the plan of it': { sql: 'explain select note from visits', gives: null },
  }
}
