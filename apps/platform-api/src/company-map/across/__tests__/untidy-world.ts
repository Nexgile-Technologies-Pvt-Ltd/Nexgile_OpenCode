/** Two databases as they have grown in a real company (#2481): types that it made itself, names that nobody would choose today, keys of a fixed length, values that are no numbers and no days, and numbers that are kept as texts. */
import type pg from 'pg'

export const ORDERS = 240
/** Ten signs, of which the last ones are spaces in the shop and nothing in the warehouse. */
export const orderNo = (n: number): string => `A-${n}`

interface Shop { admin: pg.Client; reader: string }
export async function untidy({ crmShop, erpShop }: { crmShop: Shop; erpShop: Shop }): Promise<void> {
  await crmShop.admin.query(`
    create extension if not exists citext;
    create schema grown;
    create type grown.order_kind as enum ('web', 'shop', 'It''s a gift');
    create domain grown.short_text as varchar(20) check (value <> '');
    create domain grown.euros as numeric(12, 2);
    create table grown."order" (
      "Order No" char(10) primary key, kind grown.order_kind, state grown.short_text, paid char(1), flag bit(1), active smallint, is_open boolean,
      price money, weight numeric, net grown.euros, gross numeric generated always as (net * 1.19) stored, ratio double precision, small real,
      made_at timestamp, made_tz timestamptz, until date, took interval, starts time, tags text[], info jsonb, doc bytea, mail citext, id uuid default gen_random_uuid(), span int4range, "from" text
    );
    insert into grown."order" ("Order No", kind, state, paid, flag, active, is_open, price, weight, net, ratio, small, made_at, made_tz, until, took, starts, tags, info, doc, mail, span, "from")
    select 'A-' || n, (array['web', 'shop', 'It''s a gift'])[1 + n % 3]::grown.order_kind, case when n % 5 = 0 then 'open' else 'closed' end, case when n % 2 = 0 then 'Y' else 'N' end, (n % 2)::bit(1), n % 2, n % 2 = 1,
      (n * 1.25)::numeric::money, case when n % 50 = 0 then 'NaN'::numeric else n * 0.5 end, n * 10.01, case when n = 7 then 'Infinity' when n = 8 then 'NaN' else n / 4.0 end, n / 4.0,
      timestamp '2026-03-29 00:30' + n * interval '1 hour', timestamptz '2026-03-29 00:30Z' + n * interval '1 hour', case when n % 10 = 0 then date 'infinity' when n = 11 then date '-infinity' else date '2026-01-01' + n end,
      n * interval '90 minutes', time '08:00' + n * interval '1 minute', array['t' || n % 3, 'x'], jsonb_build_object('city', case when n % 2 = 0 then 'Köln' else 'Bonn' end, 'n', n), decode('deadbeef', 'hex'),
      case when n % 2 = 0 then 'Ada@Acme.test' else 'ada@acme.TEST' end, int4range(n, n + 5), case when n % 4 = 0 then '' when n % 4 = 1 then null when n % 4 = 2 then '  ' else 'web' end
    from generate_series(1, ${ORDERS}) n;
    create table grown.positions (order_no char(10) references grown."order", pos int, part smallint, amount numeric(12, 3), primary key (order_no, pos, part));
    insert into grown.positions select 'A-' || n, p, 1, n + p / 1000.0 from generate_series(1, ${ORDERS}) n, generate_series(1, 2) p;
    create materialized view grown.per_kind as select kind, count(*) as orders, sum(net) as net from grown."order" group by kind;
    create table grown.moves (id bigint, moved_on date, kg numeric(10, 2), primary key (id, moved_on)) partition by range (moved_on);
    ${Array.from({ length: 12 }, (_, at) => `create table grown.moves_${at + 1} partition of grown.moves for values from ('2026-${String(at + 1).padStart(2, '0')}-01') to (${at === 11 ? "'2027-01-01'" : `'2026-${String(at + 2).padStart(2, '0')}-01'`});`).join('\n')}
    insert into grown.moves select n, date '2026-01-01' + n % 365, n from generate_series(1, 1000) n;
    create table grown.accounts (account_no text primary key, since date);
    insert into grown.accounts select account_no, date '2020-02-29' from sales.accounts;
    create table grown."Kunden. Liste (neu)" ("Größe ""XL""" int, "Umsatz €" numeric(12, 2), "Name des Kunden, der bestellt hat und noch nicht bezahlt hat!" text, "%" int, "a.b" text, "1st" text primary key);
    insert into grown."Kunden. Liste (neu)" select n, n * 1.5, 'K' || n, n % 100, 'x' || n % 3, 'r' || n from generate_series(1, 50) n;
    create table grown.wide (id int primary key, ${Array.from({ length: 300 }, (_, at) => `c${at} int`).join(', ')});
    insert into grown.wide (id, c0, c299) select n, n, 2 * n from generate_series(1, 10) n;
    create table grown.nothing_known (a text, b text);
    create table grown.from_file (line_no int primary key, bill_no varchar(12), city_code varchar(5), total varchar(20), points varchar(20), week varchar(2), order_no varchar(12));
    insert into grown.from_file select n, 'R' || n, lpad((n * 37 % 90)::text, 5, '0'), replace(replace(replace(to_char(n * 90.07, 'FM999,990.00'), ',', '#'), '.', ','), '#', '.'), (n * 90.07)::numeric(12, 2)::text, (1 + n % 12)::text, 'A-' || n from generate_series(1, 120) n;
    create view grown.v_orders as select "Order No" as no, net from grown."order" where paid = 'Y';
    grant usage on schema grown to ${crmShop.reader}; grant select on all tables in schema grown to ${crmShop.reader}; analyze;`)
  await erpShop.admin.query(`
    create schema grown;
    create table grown.shipments (no int primary key, order_ref varchar(12), kg numeric(10, 2), shipped_on date, state text);
    insert into grown.shipments select n, 'A-' || n, n * 2, date '2026-04-01' + n % 30, case when n % 2 = 0 then 'Open' else 'open' end from generate_series(1, ${ORDERS}) n;
    create table grown.orders (order_ref varchar(12) primary key, carrier text);
    insert into grown.orders select 'A-' || n, 'Carrier ' || n % 4 from generate_series(1, ${ORDERS}) n;
    grant usage on schema grown to ${erpShop.reader}; grant select on all tables in schema grown to ${erpShop.reader}; analyze;`)
}
