-- A made-up shop for the test of postgresql.sql: every kind once, names that are hard to write down, and marked rows.
create schema sales;
create schema "Odd ""Näme""";
create table sales.customer (id int generated always as identity primary key, name text not null, credit numeric(10,2) default 100 constraint credit_known check (credit >= 0));
comment on table sales.customer is 'Who buys é. It''s us';
comment on column sales.customer.credit is E'The limit\nof an order';
create table sales.orders (id bigserial primary key, customer_id int constraint orders_customer references sales.customer (id) on delete cascade, total numeric(10,2) not null, state text default 'open', constraint state_known check (state in ('open', 'paid')));
create index orders_state on sales.orders (state desc, total) where state = 'open';
insert into sales.customer (name) values ('MARKED-ROW-7f3a');
insert into sales.orders (customer_id, total) values (1, 5);
create view sales.open_orders as select o.id, c.name from sales.orders o join sales.customer c on c.id = o.customer_id where o.state = 'open';
create materialized view sales.totals as select customer_id, sum(total) as total from sales.orders group by customer_id;
create index totals_customer on sales.totals (customer_id);
create function sales.check_credit() returns trigger language plpgsql as $$
begin
  -- an order over the credit is refused, é 日本
  if new.total > (select credit from sales.customer where id = new.customer_id) then
    raise exception 'over the credit';
  end if;
  return new;
end $$;
create trigger check_credit before insert or update on sales.orders for each row execute function sales.check_credit();
create procedure sales.close_order(p_id bigint) language sql as $$ update sales.orders set state = 'paid' where id = p_id $$;
create function sales.twice(a int) returns int language sql as 'select a * 2';
create function sales.twice(a text) returns text language sql as 'select a || a';
create aggregate sales.total(int) (sfunc = int4pl, stype = int, initcond = '0');
create type sales.state as enum ('open', 'paid');
create domain sales.percent as numeric check (value between 0 and 100);
create type sales.pair as (a int, b text);
create table "Odd ""Näme"""."Tab|le
two" ("Col ""x""" int, "日本" text default '@@ {"end":true}');
create table sales.log (at date, x int) partition by range (at);
create table sales.log_2026 partition of sales.log for values from ('2026-01-01') to ('2027-01-01');
create table sales.empty ();
alter table sales.orders enable row level security;
create policy own on sales.orders for select using (customer_id = 1);
create extension postgres_fdw;
create server oldshop foreign data wrapper postgres_fdw options (host 'secret-host.test');
-- the reader has no right at all but to connect; the other one may not even read the list of triggers
create role reader login password '__PASSWORD__';
create role limited login password '__PASSWORD__';
revoke select on pg_catalog.pg_trigger from public;
grant select on pg_catalog.pg_trigger to reader;
