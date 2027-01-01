import { openDatabase } from '../../connectors/sql/index.ts'
import { placeOnSqlServer } from './meanings-servers.ts'
const place = await placeOnSqlServer()
const run = (s: string) => place.run(s)
try {
  await run(`create table dbo.orders (id int primary key, no varchar(20) not null, branch varchar(10), total decimal(12,2) masked with (function = 'default()'), pay float masked with (function = 'random(1, 5)'), email varchar(80) masked with (function = 'email()'), name varchar(40) masked with (function = 'partial(1, "xxx", 1)'), placed date masked with (function = 'default()'), moment datetime2 masked with (function='default()'), note nvarchar(40) masked with (function = 'default()'))`)
  for (let i = 1; i <= 20; i++) await run(`insert dbo.orders values (${i}, 'A-${i}', '${i % 2 ? 'north' : 'south'}', ${i * 10}.50, ${i * 100}, 'mia${i}@acme.test', 'Mia ${i}', '2026-12-${10 + i % 10}', '2026-12-${10 + i % 10}T10:00:00', 'hello')`)
  await run(`create table dbo.calls (id int primary key, branch varchar(10), minutes int)`)
  for (let i = 1; i <= 20; i++) await run(`insert dbo.calls values (${i}, '${i % 2 ? 'north' : 'south'}', ${i})`)
  await run(`create login zz_reader with password = 'Zz9made_up!'`).catch(() => null)
  await run(`create user zz_reader for login zz_reader`)
  await run(`grant select on schema::dbo to zz_reader`)
  await run(`exec('create schema rules')`)
  await run(`exec('create function rules.north(@b varchar(10)) returns table with schemabinding as return select 1 as ok where @b = ''north'' or is_srvrolemember(''sysadmin'') = 1')`)
  await run(`create security policy rules.calls add filter predicate rules.north(branch) on dbo.calls with (state = on)`)
  const url = place.url.replace(/\/\/[^@]*@/, '//zz_reader:' + encodeURIComponent('Zz9made_up!') + '@')
  const db = openDatabase({ url, name: 'x' } as never)!
  const q = async (s: string) => { try { console.log(s.slice(0, 150), '\n   ', JSON.stringify((await db.connection.query(s, [])).slice(0, 4))) } catch (e) { console.log(s.slice(0, 150), '\n    FAILED', String(e).slice(0, 200), (e as { code?: string }).code) } }
  await run(`exec('create schema open_part')`)
  await run(`exec('create view open_part.v_orders as select id, total as amount, total * 2 as twice, branch, email from dbo.orders')`)
  await run(`exec('create view open_part.v_sums as select branch, sum(total) as amount from dbo.orders group by branch')`)
  await run(`exec('create view open_part.v_calls as select id, minutes from dbo.calls')`)
  await run(`revoke select on schema::dbo from zz_reader`)
  await run(`grant select on schema::open_part to zz_reader`)
  for (const v of ['v_orders', 'v_sums', 'v_calls']) {
    await q(`select top (3) * from open_part.${v}`)
    await q(`select name, source_schema, source_table, source_column from sys.dm_exec_describe_first_result_set('select * from open_part.${v}', null, 1)`)
    await q(`select top (1) * into #row from open_part.${v}; select c.name, c.is_masked from tempdb.sys.columns c where c.object_id = object_id('tempdb..#row')`)
    await q(`select top (0) * into #row from open_part.${v}; select c.name, c.is_masked from tempdb.sys.columns c where c.object_id = object_id('tempdb..#row')`)
  }
  await q(`select count(*) as n from sys.masked_columns`)
  await q(`select count(*) as n from open_part.v_calls`)
  await q(`select id from open_part.v_orders where amount > 150`)
  await q(`select count(amount) as n, count(distinct amount) as d, sum(case when amount > 50 then 1 else 0 end) as s, count(distinct id) as i from open_part.v_orders`)
  await q(`select r.a, count(*) as n from (select case when amount > 50 then 1 else 0 end as a from open_part.v_orders) r group by r.a`)
  await q(`select a.id from open_part.v_orders a join open_part.v_orders b on a.email = b.email where b.id < 3`)
  await q(`select top (3) id from open_part.v_orders order by amount desc`)
  await q(`select branch, count(*) as n from open_part.v_orders group by branch having sum(amount) > 1000`)
  await db.close()
} finally { await place.close() }
process.exit(0)
