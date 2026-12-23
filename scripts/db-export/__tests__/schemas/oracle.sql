-- A made-up shop for the test of oracle.sql: every kind once, names that are hard to write down, and marked rows.
set define off
whenever sqlerror exit failure
create user sales identified by "__PASSWORD__" quota unlimited on users;
grant create session, create table, create view, create materialized view, create procedure, create trigger, create sequence, create type, create synonym, create job, create database link to sales;
create user reader identified by "__PASSWORD__";
grant create session, select_catalog_role to reader;
create user limited identified by "__PASSWORD__";
grant create session to limited;
connect sales/"__PASSWORD__"@//localhost/FREEPDB1
set define off
create table customer (id number generated always as identity primary key, name varchar2(100 char) not null, credit number(10,2) default 100 constraint credit_known check (credit >= 0), total number as (credit * 2) virtual);
comment on table customer is 'Who buys é
second line';
comment on column customer.credit is 'It''s the "limit"';
create table orders (id number primary key, customer_id number constraint orders_customer references customer(id) on delete cascade, total number(10,2) not null, state varchar2(10) default 'open', at date, constraint state_known check (state in ('open','paid')));
create index orders_state on orders (state desc, total);
create index orders_low on orders (lower(state));
insert into customer (name) values ('MARKED-ROW-7f3a');
commit;
create table logs (at date, x number) partition by range (at) (partition p0 values less than (date '2026-01-01'), partition p1 values less than (maxvalue));
create table "Odd Näme" ("Col x" number, "日本" varchar2(50) default '@@ {"end":true}');
create or replace view open_orders as select id from orders where state = 'open';
create materialized view totals as select customer_id, sum(total) t from orders group by customer_id;
create sequence seq start with 3;
create synonym o for orders;
create type pair as object (a number, b varchar2(10));
/
create or replace trigger check_credit before insert on orders for each row
declare
  c number;
begin
  -- an order over the credit is refused, é 日本
  select credit into c from customer where id = :new.customer_id;

  if :new.total > c then raise_application_error(-20001, 'over the credit'); end if;
end;
/
create or replace package shop_api as
  procedure close_order(p_id number);
end;
/
create or replace package body shop_api as
  procedure close_order(p_id number) is
  begin
    update orders set state = 'paid' where id = p_id; -- é 日本 & more
  end;
end;
/
create or replace function twice(a number) return number is begin return a * 2; end;
/
begin
  dbms_ddl.create_wrapped('create or replace procedure secret is begin dbms_output.put_line(''HIDDEN-TEXT-91c4''); end;');
end;
/
begin
  dbms_scheduler.create_job(job_name => 'NIGHTLY', job_type => 'PLSQL_BLOCK', job_action => 'begin shop_api.close_order(1); end;', repeat_interval => 'FREQ=DAILY', enabled => false);
end;
/
grant execute on shop_api to limited;
create database link oldshop connect to u identified by p using 'secret-host.test/x';
exit
