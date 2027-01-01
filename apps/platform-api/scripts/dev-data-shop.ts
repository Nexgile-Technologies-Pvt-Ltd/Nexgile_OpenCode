/**
 * WIS-4 (#2366): a made-up shop in the PostgreSQL of this machine, to connect under Settings, Databases. For work by hand and for the browser tests; never for a server.
 *
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts make [name] [--tables <n>]   prints how it is reached: host, port, database, and an account that can only read
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts company <name>                       puts the company with 12 tables and 40 questions in the place of the shop (WIS-5)
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts drop <name>
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts questions <id of a connection> <n>    writes so many made-up questions into its record
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts asked <id of a connection> <n>        puts so many made-up questions of whoever connected it on their page Ask (USE-10)
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts wrong <id of a connection> <n>        so many more questions of which somebody said "This is wrong" as they did of the newest one (DRF-5)
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts drafted <id of a connection>          says that the newest draft of the agent over it wrote every word that stands in the company map (DRF-1)
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts told <id of a connection>             says that the company map of its organisation has rested for three minutes, and waits until whoever uses it was told (CMP-7)
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts worked <id of a connection> <days>   writes the made-up questions of so many days into its record, of four people and some programs (ACR-9)
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts answers <id of a connection> <usual|slow|away>   how the source answers now, as the platform would have found it out (ACR-9)
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts pages <id of a connection> <n>        keeps its first kept answer so many times more (WIS-5)
 *   bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts sql <name> <statement>                 changes something in the shop, as its owner
 *
 * The people, their addresses and what they bought are made up. A second `make` with the same name starts anew.
 */
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { openCompany } from '../../../infra/dev/fake-warehouses/shop-company.ts'

const [command, given, ...options] = Bun.argv.slice(2)
const name = `shop_${(given ?? 'demo').toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 40)}`
const [reader, writer] = [`${name}_read`, `${name}_write`]
const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl || !['127.0.0.1', 'localhost'].includes(new URL(adminUrl).hostname)) throw new Error('TEST_DATABASE_URL has to be a PostgreSQL on this machine')

async function withClient<T>(url: string, run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    return await run(client)
  } finally {
    await client.end()
  }
}
// The names of the database and its two people hold only a-z, 0-9 and _ (see `name` above), and a name cannot be a parameter. Only a PostgreSQL on this machine is asked.
const drop = () => withClient(adminUrl, async (client) => {
  // nosemgrep: sql-built-from-strings
  await client.query(`drop database if exists ${name} with (force)`)
  // nosemgrep: sql-built-from-strings
  await client.query(`drop role if exists ${reader}`)
  // nosemgrep: sql-built-from-strings
  await client.query(`drop role if exists ${writer}`)
})

if (command === 'drop') await drop()
else if (command === 'make') {
  const more = Number(options[options.indexOf('--tables') + 1] ?? 0) || 0
  const password = randomBytes(18).toString('base64url')
  await drop()
  await withClient(adminUrl, async (client) => {
    // nosemgrep: sql-built-from-strings
    await client.query(`create database ${name}`)
    // nosemgrep: sql-built-from-strings
    await client.query(`create role ${reader} login password '${password}'`)
    // nosemgrep: sql-built-from-strings
    await client.query(`create role ${writer} login password '${password}'`)
  })
  const url = new URL(adminUrl)
  url.pathname = `/${name}`
  // nosemgrep: sql-built-from-strings
  await withClient(url.toString(), (client) => client.query(`
    create schema sales; create schema stock; create schema hr;
    create table sales.customers (id int primary key, name text not null, email text, phone text, city text, since date);
    insert into sales.customers select n, 'Customer ' || n, 'customer-' || n || '@acme.test', '+49 30 5550' || lpad(n::text, 4, '0'), (array['Berlin', 'Köln', 'Hamburg', 'Leipzig'])[1 + n % 4], date '2024-01-01' + n from generate_series(1, 400) n;
    create table sales.orders (id int primary key, customer_id int, total numeric(38, 2), paid_at timestamptz, is_test boolean not null default false, tags text[]);
    insert into sales.orders select n, 1 + (n * 7) % 400, (n % 90) * 1.5 + 4, timestamptz '2026-11-01 00:00Z' + n * interval '10 minutes', n % 50 = 0, array['web', 'shop'] from generate_series(1, 9000) n;
    comment on table sales.orders is 'One row for each order. Paid ones have a date.'; comment on column sales.orders.total is 'In euros, with tax.';
    create view sales.contact_list as select id, email as contact, city from sales.customers;
    create view sales.totals as select customer_id, sum(total) as total from sales.orders where not is_test group by customer_id;
    create table stock.articles (id int primary key, title text, pieces int);
    insert into stock.articles select n, 'Article ' || n, n % 30 from generate_series(1, 300) n;
    create table hr.people (id int primary key, name text, salary int);
    insert into hr.people values (1, 'Made Up', 4711);
    ${Array.from({ length: more }, (_, n) => `create table stock.part_${String(n + 1).padStart(5, '0')} (id int, title text);`).join('\n')}
    grant usage on schema sales, stock, hr to ${reader}, ${writer};
    grant select on all tables in schema sales, stock, hr to ${reader}, ${writer};
    grant insert, update, delete on sales.orders to ${writer};
    analyze;`))
  console.log(JSON.stringify({ host: '127.0.0.1', port: Number(url.port || 5432), database: name, user: reader, writer, password }))
} else if (command === 'company') {
  const url = new URL(adminUrl)
  url.pathname = `/${name}`
  await withClient(url.toString(), async (client) => {
    await client.query('drop schema sales, stock, hr cascade')
    await openCompany((statement, values) => client.query(statement, values), [reader])
  })
} else if (command === 'questions') {
  const platform = new URL(adminUrl)
  platform.pathname = new URL(process.env.DATABASE_URL!).pathname
  await withClient(platform.toString(), (client) => client.query(`
    insert into data_questions (id, org_id, connection_id, connection_name, user_id, title, statement, state, reason, tables, row_count, stated_bytes, read_bytes, ms, asked_at, seen_at)
    select gen_random_uuid(), c.org_id, c.id, c.name, c.created_by, 'Question ' || n, 'SELECT ' || n || ' FROM sales.orders', case when n % 5 = 0 then 'refused' else 'ok' end, case when n % 5 = 0 then 'writes' end, '["sales.orders"]'::jsonb,
      case when n % 5 = 0 then null else n end, 1000 * n, 1000 * n, 20, now() - n * interval '7 minutes', now() - n * interval '7 minutes'
    from data_connections c, generate_series(1, $2::int) n where c.id = $1`, [given, Number(options[0])]))
} else if (command === 'worked') {
  const platform = new URL(adminUrl)
  platform.pathname = new URL(process.env.DATABASE_URL!).pathname
  // the same rows in each run: on a weekday more than on a Sunday, and the nights belong to the programs
  await withClient(platform.toString(), (client) => client.query(`
    insert into data_questions (id, org_id, connection_id, connection_name, user_id, title, statement, state, reason, tables, row_count, stated_bytes, read_bytes, usd, ms, is_program, asked_at, seen_at)
    select gen_random_uuid(), c.org_id, c.id, c.name, p.ids[1 + k % cardinality(p.ids)], 'Question ' || d || '-' || k, 'SELECT ' || k || ' FROM sales.orders', case when k % 9 = 8 then 'refused' else 'ok' end, case when k % 9 = 8 then 'bytes' end,
      '["sales.orders"]'::jsonb, case when k % 9 = 8 then null else k end, 40000000 * (1 + k % 7), case when k % 9 = 8 then null else 40000000 * (1 + k % 7) end, case when k % 9 = 8 then null else 0.00025 * (1 + k % 7) end,
      case when k % 9 = 8 then null else 400 + 900 * ((d * 5 + k * 3) % 11) end, k % 6 = 5, t.at, t.at
    from data_connections c
    cross join lateral (select array_agg(m.user_id order by m.user_id = c.created_by desc, m.user_id) as ids from memberships m where m.org_id = c.org_id) p
    cross join generate_series(0, $2::int - 1) d cross join generate_series(0, 24) k
    cross join lateral (select now() - d * interval '1 day' - k * interval '1 second' as at) t
    where c.id = $1 and k < case extract(isodow from t.at) when 7 then 4 when 6 then 7 else 12 + d % 5 * 3 end`, [given, Number(options[0])]))
} else if (command === 'answers') {
  const platform = new URL(adminUrl)
  platform.pathname = new URL(process.env.DATABASE_URL!).pathname
  const how = options[0] ?? 'usual'
  await withClient(platform.toString(), (client) => client.query(`
    insert into data_source_load (org_id, connection_id, away_since, tried_at, slow_since, slow_times, looked_at)
    select c.org_id, c.id, case when $2 = 'away' then now() - interval '6 minutes' end, case when $2 = 'away' then now() end, case when $2 = 'slow' then now() - interval '4 minutes' end, case when $2 = 'slow' then 4.5 end, now() from data_connections c where c.id = $1
    on conflict (org_id, connection_id) do update set away_since = excluded.away_since, tried_at = excluded.tried_at, slow_since = excluded.slow_since, slow_times = excluded.slow_times, looked_at = excluded.looked_at`, [given, how]))
} else if (command === 'asked') {
  const platform = new URL(adminUrl)
  platform.pathname = new URL(process.env.DATABASE_URL!).pathname
  await withClient(platform.toString(), (client) => client.query(`
    insert into company_map_asked (org_id, id, person_id, question, question_key, state, reasons, created_at, ended_at)
    select c.org_id, gen_random_uuid(), c.created_by, 'How many lamps did we sell in week ' || n || '?', encode(sha256(convert_to('made up ' || n, 'UTF8')), 'hex'), 'none', '[{"why": "other"}]'::jsonb,
      now() - n * interval '9 minutes', now() - n * interval '9 minutes'
    from data_connections c, generate_series(1, $2::int) n where c.id = $1`, [given, Number(options[0])]))
} else if (command === 'wrong') {
  const platform = new URL(adminUrl)
  platform.pathname = new URL(process.env.DATABASE_URL!).pathname
  await withClient(platform.toString(), (client) => client.query(`
    with last as (select w.* from company_wrong_answers w join data_connections c on c.org_id = w.org_id where c.id = $1 order by w.created_at desc limit 1),
    more as (
      insert into company_wrong_answers (org_id, id, question, question_key, plan, needs, state, reason, entry, time_zone, looker_id, created_at, looked_at)
      select org_id, gen_random_uuid(), 'How many lamps did we sell in week ' || n || '?', encode(sha256(convert_to('made up ' || n, 'UTF8')), 'hex'), plan, needs, 'unsure', 'nothing', entry, time_zone, looker_id,
        created_at - n * interval '1 minute', created_at
      from last, generate_series(1, $2::int) n returning *)
    insert into company_wrong_said (org_id, id, wrong_id, person_id, about_kind, about_id, question, said, right_is, at, told_state)
    select m.org_id, gen_random_uuid(), m.id, s.person_id, s.about_kind, s.about_id, m.question, 'There were more of them.', '371', m.created_at, 'unsure'
    from more m join last l on l.org_id = m.org_id join company_wrong_said s on s.org_id = l.org_id and s.wrong_id = l.id`, [given, Number(options[0])]))
} else if (command === 'drafted') {
  const platform = new URL(adminUrl)
  platform.pathname = new URL(process.env.DATABASE_URL!).pathname
  await withClient(platform.toString(), (client) => client.query(`
    insert into company_draft_entries (org_id, run_id, kind, entry_id, part, title, place, written_at)
    select e.org_id, r.id, e.kind, e.entry_id, 'area Area ' || (row_number() over (order by e.entry_id)) / 25, 'Area ' || (row_number() over (order by e.entry_id)) / 25, 10 + (row_number() over (order by e.entry_id)) / 25, now()
    from data_connections c, company_map_entries e, lateral (select id from company_draft_runs where org_id = c.org_id order by created_at desc limit 1) r
    where c.id = $1 and e.org_id = c.org_id and e.kind = 'word' on conflict do nothing`, [given]))
} else if (command === 'told') {
  const platform = new URL(adminUrl)
  platform.pathname = new URL(process.env.DATABASE_URL!).pathname
  await withClient(platform.toString(), async (client) => {
    // Nothing of these texts comes from outside: the words stand here, and the connection is a parameter
    const ofMap = 'from company_maps m join data_connections c on c.org_id = m.org_id where c.id = $1'
    // every version together, so that each moment still means the same one
    for (const [table, moment] of [['company_maps', 'version_at'], ['company_map_versions', 'made_at']]) {
      // nosemgrep: sql-built-from-strings
      await client.query(`update ${table} set ${moment} = ${moment} - interval '3 minutes' where org_id = (select m.org_id ${ofMap})`, [given])
    }
    for (const until = Date.now() + 100_000; ; await Bun.sleep(1_000)) {
      // nosemgrep: sql-built-from-strings
      const { rows } = await client.query(`select m.told_version >= m.version as told ${ofMap}`, [given])
      if (rows[0]?.told) break
      if (Date.now() > until) throw new Error('Nobody was told within 100 seconds.')
    }
  })
} else if (command === 'pages') {
  const platform = new URL(adminUrl)
  platform.pathname = new URL(process.env.DATABASE_URL!).pathname
  await withClient(platform.toString(), (client) => client.query(`
    insert into data_pages (org_id, id, connection_id, title, statement, look, opens_with, kept, kept_rules, kept_at, created_by, created_at, updated_at)
    select p.org_id, gen_random_uuid(), p.connection_id, 'Kept answer ' || n, p.statement, p.look, p.opens_with, p.kept, p.kept_rules, p.kept_at, p.created_by, now() - n * interval '7 minutes', now() - n * interval '7 minutes'
    from (select * from data_pages where connection_id = $1 order by created_at limit 1) p, generate_series(1, $2::int) n`, [given, Number(options[0])]))
} else if (command === 'sql') {
  const url = new URL(adminUrl)
  url.pathname = `/${name}`
  await withClient(url.toString(), (client) => client.query(options.join(' ')))
} else throw new Error('Say make, company, drop, questions, asked, wrong, drafted, told, pages or sql.')
