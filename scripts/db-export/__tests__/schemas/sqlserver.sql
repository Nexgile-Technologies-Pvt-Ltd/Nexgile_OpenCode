-- A made-up shop for the test of sqlserver.sql: every kind once, names that are hard to write down, and marked rows.
set quoted_identifier on;
set ansi_nulls on;
GO
create database shop;
GO
use shop;
GO
create schema sales;
GO
create type sales.money2 from decimal(10,2) not null;
GO
create type sales.lines as table (id int not null, name nvarchar(50) null);
GO
create table sales.customer (id int identity(1,1) constraint customer_key primary key, name nvarchar(100) not null, credit decimal(10,2) constraint credit_default default 100 constraint credit_known check (credit >= 0), total as (credit * 2) persisted);
exec sp_addextendedproperty 'MS_Description', N'Who buys é', 'schema', 'sales', 'table', 'customer';
create table sales.orders (id bigint identity(5,2) constraint orders_key primary key nonclustered, customer_id int constraint orders_customer references sales.customer (id) on delete cascade, total sales.money2, state varchar(10) constraint state_known check (state in ('open', 'paid')), at datetime2(3));
create index orders_state on sales.orders (state desc) include (total) where state = 'open';
insert into sales.customer (name) values (N'MARKED-ROW-7f3a');
create sequence sales.seq as int start with 3;
create synonym sales.o for sales.orders;
GO
create view sales.open_orders as
select id from sales.orders where state = 'open';
GO
create procedure sales.close_order @id bigint as
begin
  update sales.orders set state = 'paid' where id = @id; -- é 日本
end
GO
create procedure sales.secret with encryption as select 'HIDDEN-TEXT-91c4';
GO
create function sales.twice(@a int) returns int as begin return @a * 2 end
GO
create trigger sales.check_credit on sales.orders after insert as
begin
  -- an order over the credit is refused, é 日本
  if exists (select 1 from inserted i join sales.customer c on c.id = i.customer_id where i.total > c.credit) throw 50001, 'over the credit', 1;
end
GO
create trigger no_drop on database for drop_table as rollback;
GO
create table [Odd "Näme] ([Col ]] "x" 1] int, [日本] nvarchar(max) constraint odd_default default N'@@ {"end":true}');
GO
exec sp_addlinkedserver @server = 'OLDSHOP', @srvproduct = '', @provider = 'MSOLEDBSQL', @datasrc = 'secret-host.test';
GO
exec msdb.dbo.sp_add_job @job_name = 'Close "old" orders';
exec msdb.dbo.sp_add_jobstep @job_name = 'Close "old" orders', @step_name = 'one', @subsystem = 'TSQL', @database_name = 'shop', @command = 'exec sales.close_order 1;
-- line <2> & more';
GO
create login reader with password = '__PASSWORD__';
create login limited with password = '__PASSWORD__';
GO
create user reader for login reader;
grant view definition to reader;
create user limited for login limited;
grant view definition to limited;
GO
use msdb;
GO
create user reader for login reader;
grant select on dbo.sysjobs to reader;
grant select on dbo.sysjobsteps to reader;
GO
