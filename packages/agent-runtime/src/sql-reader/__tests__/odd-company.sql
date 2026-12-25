-- A made-up company for the tests of the reader: names that need care, keys that are missing, and values that do not fit. It holds nothing real.
create schema sales;
create schema "Lager 2";
create schema archive;

create type sales.order_state as enum ('open', 'shipped', 'closed');
create domain sales.country_code as char(2) check (value ~ '^[A-Z]{2}$');

create table sales.customers (
  id integer generated always as identity primary key,
  customer_no varchar(12) not null unique,
  name varchar(80) not null,
  email text,
  country sales.country_code,
  credit_limit numeric(12, 2),
  updated_at timestamptz not null default now()
);
comment on table sales.customers is 'Companies that buy from us.';
comment on column sales.customers.credit_limit is 'The most that may be open, in the currency of the country.';

create table sales.companies (company_no integer primary key, title text not null);
create table sales.persons (person_no integer primary key, last_name text not null);

-- A reserved word, capital letters, spaces and umlauts
create table sales."order" (
  order_no integer primary key,
  customer_no varchar(12) not null,
  billing_customer_id integer,
  status sales.order_state not null,
  channel text check (channel in ('web', 'phone', 'it''s (new)')),
  "Größe (cm)" numeric(6, 1),
  "select" boolean not null default false,
  tags text[],
  parent_order_no integer,
  partner_id integer,
  partner_type smallint
);
comment on column sales."order".partner_type is '1 = person, 2 = company';

-- A link of two columns together, and one that is declared
create table sales.order_lines (
  order_no integer not null,
  line_no integer not null,
  article varchar(20) not null,
  quantity integer not null,
  price numeric(12, 2) not null,
  currency char(3) not null default 'EUR',
  primary key (order_no, line_no),
  foreign key (order_no) references sales."order" (order_no)
);
create table "Lager 2"."Lieferungen" ("Lieferung Nr" integer primary key, order_no integer not null, line_no integer not null, "Geliefert am" date);
create table "Lager 2"."Artikel" ("Artikel-Nr" varchar(20) primary key, "Bezeichnung" text not null, "Foto" bytea, "Maße" jsonb, "Gewicht" real);

-- The same names in another schema, and a copy that somebody forgot
create table archive.customers (id integer primary key, customer_no varchar(12) not null unique, name varchar(80));
create table sales.customers_bak_2019 as select * from sales.customers with no data;

create table sales.no_rows (id uuid primary key, customer_id integer, note text);
-- No key is declared: `ticket_id` is different in each row
create table sales.tickets (ticket_id integer, customer_id integer, subject text, state varchar(10));

create view sales.open_orders as select order_no, customer_no, status from sales."order" where status = 'open';
create view sales.open_orders_of_companies as select o.order_no, c.name from sales.open_orders o join sales.customers c using (customer_no);

insert into sales.customers (customer_no, name, email, country, credit_limit) select 'C-' || (1000 + n), 'Customer ' || n, 'c' || n || '@acme.test', 'DE', 1000 from generate_series(1, 200) n;
insert into sales.companies select n, 'Company ' || n from generate_series(1, 50) n;
insert into sales.persons select n, 'Person ' || n from generate_series(1, 80) n;
insert into sales."order" (order_no, customer_no, billing_customer_id, status, channel, tags, parent_order_no, partner_id, partner_type)
  select n, case when n % 50 = 0 then 'C-9' || n else 'C-' || (1000 + n % 200 + 1) end, 1 + n % 200, (array['open', 'shipped', 'closed'])[1 + n % 3]::sales.order_state, 'web', array['a'], case when n > 10 and n % 7 = 0 then n - 10 end,
  case when n % 2 = 0 then 1 + n % 50 else 1 + n % 80 end, case when n % 2 = 0 then 2 else 1 end from generate_series(1, 500) n;
insert into sales.order_lines select n, l, 'A-' || (100 + (n + l) % 90), 1 + n % 5, 9.90 from generate_series(1, 500) n, generate_series(1, 3) l;
insert into "Lager 2"."Artikel" ("Artikel-Nr", "Bezeichnung") select 'A-' || (99 + n), 'Artikel ' || n from generate_series(1, 90) n;
insert into "Lager 2"."Lieferungen" select n, n, 1 + n % 3, date '2026-01-01' + n from generate_series(1, 300) n;
insert into archive.customers select n, 'C-' || (1000 + n), 'Old ' || n from generate_series(1, 200) n;
insert into sales.tickets select n, 1 + n % 200, 'Call customer ' || n, 'new' from generate_series(1, 60) n;
analyze;
