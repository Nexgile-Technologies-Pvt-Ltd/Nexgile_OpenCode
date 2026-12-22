-- A made-up shop for the test of mysql.sql: every kind once, names that are hard to write down, and marked rows.
create database shop;
use shop;
create table customer (id int auto_increment primary key, name varchar(100) not null comment 'Who''s buying\nline 2', credit decimal(10,2) default 100, email varchar(200) unique, total decimal(12,2) as (credit * 2) stored,
  seen timestamp default current_timestamp on update current_timestamp, constraint credit_known check (credit >= 0)) comment 'Who buys é';
create table orders (id bigint auto_increment primary key, customer_id int, total decimal(10,2) not null, state varchar(10) default 'open', at datetime(3), constraint state_known check (state in ('open', 'paid')),
  constraint orders_customer foreign key (customer_id) references customer (id) on delete cascade, key orders_state (state desc, total), key orders_low ((lower(state))));
insert into customer (name) values ('MARKED-ROW-7f3a');
create view open_orders as select id from orders where state = 'open';
create table `Odd "Nä``me` (`Col "x"` int, `日本` text default ('@@ {"end":true}'), c varchar(40) default '\\ ''q''');
create table log (at date not null, x int) partition by range (year(at)) (partition p0 values less than (2026), partition p1 values less than maxvalue);
delimiter //
create procedure close_order(in p_id bigint, out n int)
begin
  -- closes é 日本
  update orders set state = 'paid' where id = p_id;
  set n = row_count();
end//
create function twice(a int) returns int deterministic no sql comment 'doubles' return a * 2//
create trigger check_credit before insert on orders for each row
begin
  -- an order over the credit is refused, é 日本
  if new.total > (select credit from customer where id = new.customer_id) then signal sqlstate '45000' set message_text = 'over the credit'; end if;
end//
create event nightly on schedule every 1 day disable do delete from orders where state = 'paid'//
delimiter ;
create server oldshop foreign data wrapper mysql options (host 'secret-host.test', user 'u', password 'p', database 'd');
create user reader identified by '__PASSWORD__';
grant references, show view, trigger, event on shop.* to reader;
grant select on shop.open_orders to reader;
grant select on mysql.servers to reader;
grant show_routine on *.* to reader;
create user limited identified by '__PASSWORD__';
grant references on shop.* to limited;
