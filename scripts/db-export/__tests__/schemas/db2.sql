-- A made-up shop for the test of db2.sql: every kind once, names that are hard to write down, and marked rows.
create schema sales;
create table sales.customer (id int not null generated always as identity primary key, name varchar(100) not null, credit decimal(10,2) default 100, total decimal(12,2) generated always as (credit * 2), constraint credit_known check (credit >= 0));
comment on table sales.customer is 'Who buys é. It''s "us"';
comment on column sales.customer.credit is 'The limit';
create distinct type sales.money2 as decimal(10,2);
create table sales.orders (id bigint not null primary key, customer_id int, total decimal(10,2) not null, state varchar(10) default 'open', at timestamp(3), m sales.money2, constraint orders_customer foreign key (customer_id) references sales.customer(id) on delete cascade, constraint state_known check (state in ('open','paid')));
create index sales.orders_state on sales.orders (state desc, total);
create unique index sales.orders_low on sales.orders (lower(state), id) include (total);
insert into sales.customer (name) values ('MARKED-ROW-7f3a');
create table "SALES"."Odd ""Näme" ("Col ""x""" int, "日本" varchar(50) default '@@ {"end":true}');
create table sales.logs (at date, x int) partition by range (at) (starting '2026-01-01' ending '2026-12-31' every 6 months);
create view sales.open_orders as select id from sales.orders where state = 'open';
create table sales.totals as (select customer_id, count(*) n, sum(total) t from sales.orders group by customer_id) data initially deferred refresh deferred;
create sequence sales.seq start with 3;
create alias sales.o for sales.orders;
create variable sales.v varchar(10) default 'x';
create type sales.arr as int array[10];
create module sales.api;
create function sales.twice(a int) returns int language sql deterministic no external action return a*2;
--#SET TERMINATOR @
create procedure sales.close_order(in p_id bigint, out n int) language sql
begin
  -- closes é 日本
  update sales.orders set state = 'paid' where id = p_id; get diagnostics n = row_count;
end@
create procedure sales.close_order(in p_id bigint) language sql
begin
  update sales.orders set state = 'paid' where id = p_id;
end@
create trigger sales.check_credit before insert on sales.orders referencing new as n for each row
begin
  -- an order over the credit is refused, é 日本
  if n.total > (select credit from sales.customer where id = n.customer_id) then signal sqlstate '75001' set message_text = 'over the credit'; end if;
end@
alter module sales.api publish procedure hello() language sql begin declare x int; set x = 1; end@
call dbms_ddl.create_wrapped('create procedure sales.secret() language sql begin declare x varchar(30); set x = ''HIDDEN-TEXT-91c4''; end')@
create or replace package sales.pay as
  procedure run(p_id integer);
end pay;
@
create or replace package body sales.pay as
  procedure run(p_id integer) is
  begin
    -- pays
    update sales.orders set state = 'paid' where id = p_id;
  end run;
end pay;
@
grant connect on database to user reader@
grant connect on database to user limited@
-- the limited login may not read the list of triggers
revoke select on syscat.triggers from public@
grant select on syscat.triggers to user reader@
