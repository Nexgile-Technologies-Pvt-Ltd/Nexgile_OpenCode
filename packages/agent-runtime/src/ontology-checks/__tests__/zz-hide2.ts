import { openDatabase } from '../../connectors/sql/index.ts'
import { placeOn } from './meanings-servers.ts'
const place = await placeOn('oracle')
const S = place.schema
const run = (s: string) => place.run(s)
try {
  await run(`create table ${S}.orders (id number primary key, no varchar2(20) not null, branch varchar2(10), total number(12,2), pay binary_double, email varchar2(80), name varchar2(40), placed date, moment timestamp, note varchar2(40))`)
  for (let i = 1; i <= 20; i++) await run(`insert into ${S}.orders values (${i}, 'A-${i}', '${i % 2 ? 'north' : 'south'}', ${i * 10}.50, ${i * 100}, 'mia${i}@acme.test', 'Mia ${i}', date '2026-12-${10 + i % 10}', timestamp '2026-12-${10 + i % 10} 10:00:00', 'hello')`)
  await run(`create table ${S}.calls (id number primary key, branch varchar2(10), minutes number)`)
  for (let i = 1; i <= 20; i++) await run(`insert into ${S}.calls values (${i}, '${i % 2 ? 'north' : 'south'}', ${i})`)
  await run(`commit`).catch(() => null)
  await run(`begin execute immediate 'drop user zz_reader cascade'; exception when others then null; end;`)
  await run(`create user zz_reader identified by "Zz9made_up"`)
  await run(`grant create session to zz_reader`)
  await run(`grant select on ${S}.orders to zz_reader`)
  await run(`grant select on ${S}.calls to zz_reader`)
  for (const [n, c] of ['total', 'pay', 'email', 'name', 'placed', 'moment', 'note'].entries()) {
    await run(n === 0 ? `begin dbms_redact.add_policy(object_schema => '${S}', object_name => 'ORDERS', column_name => '${c.toUpperCase()}', policy_name => 'hide_orders', function_type => dbms_redact.full, expression => '1=1'); end;`
      : `begin dbms_redact.alter_policy(object_schema => '${S}', object_name => 'ORDERS', policy_name => 'hide_orders', action => dbms_redact.add_column, column_name => '${c.toUpperCase()}', function_type => ${c === 'pay' ? 'dbms_redact.random' : 'dbms_redact.full'}); end;`)
  }
  await run(`create or replace function ${S}.only_north(s varchar2, t varchar2) return varchar2 as begin return 'branch = ''north'''; end;`)
  await run(`begin dbms_rls.add_policy('${S}', 'CALLS', 'north', '${S}', 'only_north', 'select'); end;`)
  const url = place.url.replace(/\/\/[^@]*@/, '//zz_reader:Zz9made_up@')
  const db = openDatabase({ url, name: 'x' } as never)!
  const q = async (s: string) => { try { console.log(s.slice(0, 170), '\n   ', JSON.stringify((await db.connection.query(s, [])).slice(0, 4))) } catch (e) { console.log(s.slice(0, 170), '\n    FAILED', String(e).slice(0, 200), (e as { code?: string }).code) } }
  const d = await db.reader.describe([{ schema: S, name: 'ORDERS' }, { schema: S, name: 'CALLS' }])
  console.log(JSON.stringify(d.tables.map((t) => [t.name, t.someRowsOnly, t.columns.filter((c) => c.masked).map((c) => c.name)])))
  await run(`create view ${S}.v_orders as select id, total * 2 as twice, branch, email, count(*) over () as many from ${S}.orders`); await run(`grant select on ${S}.v_orders to zz_reader`); await run(`create view ${S}.v_calls as select * from ${S}.calls`); await run(`grant select on ${S}.v_calls to zz_reader`)
  console.log(JSON.stringify((await db.reader.describe([{ schema: S, name: 'V_ORDERS' }, { schema: S, name: 'V_CALLS' }])).tables.map((t) => [t.name, t.someRowsOnly, t.columns.filter((c) => c.masked).map((c) => c.name)])))
  await q(`select count(*) as n from ${S}.v_calls`)
  await q(`select * from ${S}.orders where rownum < 3`)
  await q(`select sum(total) as a, avg(total) as b, max(placed) as c, sum(pay) as p, max(moment) as m, count(distinct name) as n, count(total) as ct, count(*) as al, sum(case when total > 50 then 1 else 0 end) as s from ${S}.orders`)
  await q(`select sum(case when total is null then 0 else 1 end) as s, count(note) as n from ${S}.orders`)
  await q(`select sum(v) as s, count(v) as n, count(w) as w from (select total as v, 1 as w from ${S}.orders) r`)
  await q(`select count(*) as n from ${S}.orders where total > 100`)
  await q(`select r.v, count(*) as n from (select total * 2 as v from ${S}.orders) r group by r.v`)
  await q(`select r.v, count(*) as n from (select case when total > 50 then 1 else 0 end as v from ${S}.orders) r group by r.v`)
  await q(`select id from ${S}.orders order by total desc fetch first 3 rows only`)
  await q(`select count(*) as n from ${S}.calls`)
  await q(`select object_owner, object_name, enable, sel from all_policies where object_owner = '${S}'`)
  await q(`select view_name from all_views where view_name like '%REDACT%'`)
  await q(`select * from redaction_columns`)
  await q(`select table_name, column_name, data_default from all_tab_cols where table_name = 'ORDERS' and owner = '${S}'`)
  await q(`select column_name, num_distinct, low_value from all_tab_col_statistics where owner = '${S}' and table_name = 'ORDERS'`)
  await q(`create table zz as select * from ${S}.orders`)
  await q(`select object_name, object_type from all_objects where object_name like '%REDACT%' and rownum < 20`)
  await q(`select dump(total) as d, to_char(total) as t, total + 0 as z, nvl(total, 5) as n from ${S}.orders where id = 3`)
  await q(`select id from ${S}.orders where total <> 0 and id = 3`)
  await db.close()
} finally { await place.close().catch((e) => console.log(String(e).slice(0, 200))) }
process.exit(0)
