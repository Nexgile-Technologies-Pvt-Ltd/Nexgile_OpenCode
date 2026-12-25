-- The made-up company of odd-company.sql in SQL Server: the same names, keys and mistakes, and what only SQL Server has. It holds nothing real.
create schema sales;
GO
create schema [Lager 2];
GO
create schema archive;
GO
create type sales.country_code from char(2) null;
GO
create table sales.customers (
  id int identity primary key,
  customer_no varchar(12) not null constraint uq_customer_no unique,
  name nvarchar(80) not null,
  email nvarchar(200),
  country sales.country_code,
  credit_limit decimal(12, 2),
  updated_at datetime2 not null default sysutcdatetime(),
  row_no rowversion
);
exec sp_addextendedproperty 'MS_Description', N'Companies that buy from us.', 'schema', 'sales', 'table', 'customers';
exec sp_addextendedproperty 'MS_Description', N'The most that may be open, in the currency of the country.', 'schema', 'sales', 'table', 'customers', 'column', 'credit_limit';
create table sales.companies (company_no int primary key, title nvarchar(200) not null);
create table sales.persons (person_no int primary key, last_name nvarchar(80) not null);
create table sales.[order] (
  order_no int primary key,
  customer_no varchar(12) not null,
  billing_customer_id int,
  status varchar(10) not null check (status in ('open', 'shipped', 'closed')),
  channel varchar(20) check (channel in ('web', 'phone', 'it''s (new)')),
  [Größe (cm)] decimal(6, 1),
  [select] bit not null default 0,
  [odd ]] name]]s] nvarchar(10),
  parent_order_no int,
  partner_id int,
  partner_type smallint,
  shape geometry,
  total decimal(18, 0)
);
exec sp_addextendedproperty 'MS_Description', N'1 = person, 2 = company', 'schema', 'sales', 'table', 'order', 'column', 'partner_type';
create table sales.order_lines (
  order_no int not null constraint fk_line_order references sales.[order] (order_no),
  line_no int not null,
  article varchar(20) collate Latin1_General_BIN2 not null,
  quantity int not null check (quantity > 0),
  price money not null,
  currency char(3) not null default 'EUR',
  primary key (order_no, line_no)
);
create table [Lager 2].[Lieferungen] ([Lieferung Nr] int primary key, order_no int not null, line_no int not null, [Geliefert am] date);
create table [Lager 2].[Artikel] ([Artikel-Nr] nvarchar(20) primary key, [Bezeichnung] ntext not null, [Foto] varbinary(max), [Daten] xml, [Gewicht] real);
create table archive.customers (id int primary key, customer_no varchar(12) not null unique, name nvarchar(80));
create table sales.no_rows (id uniqueidentifier primary key, customer_id int, note nvarchar(max));
create table sales.tickets (ticket_id int, customer_id int, subject nvarchar(200), state varchar(10));
-- A table whose old rows the database keeps in another one by itself
create table sales.prices (price_id int primary key, article varchar(20), amount money, valid_from datetime2 generated always as row start not null, valid_to datetime2 generated always as row end not null, period for system_time (valid_from, valid_to)) with (system_versioning = on (history_table = sales.prices_before));
GO
select * into sales.customers_bak_2019 from sales.customers where 1 = 0;
GO
create view sales.open_orders as select order_no, customer_no, status from sales.[order] where status = 'open';
GO
create view sales.open_orders_of_companies as select o.order_no, c.name from sales.open_orders o join sales.customers c on c.customer_no = o.customer_no;
GO
create procedure sales.close_order @order_no int as update sales.[order] set status = 'closed' where order_no = @order_no;
GO
create function dbo.numbers (@n int) returns table as return (select top (@n) cast(row_number() over (order by (select null)) as int) as n from sys.all_columns a cross join sys.all_columns b);
GO
insert into sales.customers (customer_no, name, email, country, credit_limit) select concat('C-', 1000 + n), concat('Customer ', n), concat('c', n, '@acme.test'), 'DE', 1000 from dbo.numbers(200);
insert into sales.companies select n, concat('Company ', n) from dbo.numbers(50);
insert into sales.persons select n, concat('Person ', n) from dbo.numbers(80);
insert into sales.[order] (order_no, customer_no, billing_customer_id, status, channel, parent_order_no, partner_id, partner_type)
  select n, case when n % 50 = 0 then concat('C-9', n) else concat('C-', 1000 + n % 200 + 1) end, 1 + n % 200, choose(1 + n % 3, 'open', 'shipped', 'closed'), 'web', case when n > 10 and n % 7 = 0 then n - 10 end,
  case when n % 2 = 0 then 1 + n % 50 else 1 + n % 80 end, case when n % 2 = 0 then 2 else 1 end from dbo.numbers(500);
insert into sales.order_lines select a.n, b.n, concat('A-', 100 + (a.n + b.n) % 90), 1 + a.n % 5, 9.90, 'EUR' from dbo.numbers(500) a cross join dbo.numbers(3) b;
insert into [Lager 2].[Artikel] ([Artikel-Nr], [Bezeichnung]) select concat('A-', 99 + n), concat('Artikel ', n) from dbo.numbers(90);
insert into [Lager 2].[Lieferungen] select n, n, 1 + n % 3, dateadd(day, n, '2026-01-01') from dbo.numbers(300);
insert into archive.customers select n, concat('C-', 1000 + n), concat('Old ', n) from dbo.numbers(200);
insert into sales.tickets select n, 1 + n % 200, concat('Call customer ', n), 'new' from dbo.numbers(60);
insert into sales.prices (price_id, article, amount) select n, concat('A-', 99 + n), 1 from dbo.numbers(90);
