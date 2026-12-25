-- The returns desk of Stockly (ONT-8, #1394): 20 tables beside the 20 of the warehouse, in a schema of their own. Together they are the
-- database of one process: goods come back, somebody looks at them, somebody decides, and the money or a new shipment goes out.
-- As in the warehouse, a part of the links is declared and the others are only meant, and some names explain nothing. What is true about
-- it stands in right.yaml. Every value follows from a number, so each install gives the same rows. Nobody in it is real.
create schema service;
set local search_path to service, public;

create table segments (code text primary key, label text not null, return_days smallint not null);
comment on table segments is 'Groups of customers. The group says how long goods can come back';
insert into segments values ('A', 'Key accounts', 60), ('B', 'Trade', 30), ('C', 'Private', 30);

-- cust_no is the number of the customer in the finance system
create table customers (cust_no text primary key, name text not null, email text not null, phone text, segment text not null, blocked boolean not null default false, since date not null);
insert into customers select 'cus-' || 1000 + n, 'Customer ' || n || ' Example', 'customer' || n || '@example.test', case when n % 3 = 0 then '+00 555 ' || 1000 + n end, chr(65 + n % 3), n % 19 = 0, date '2024-01-01' + n * 11 from generate_series(1, 40) n;

create table customer_addresses (id integer primary key, cust_no text not null references customers, kind text not null, street text not null, postcode text not null, city text not null, country char(2) not null);
comment on column customer_addresses.kind is 'delivery or invoice';
insert into customer_addresses select n, 'cus-' || 1001 + (n - 1) % 40, case when n > 40 then 'invoice' else 'delivery' end, n || ' Nowhere Street', lpad((n * 977 % 90000 + 10000)::text, 5, '0'), (array['Hamburg', 'Lyon', 'Leeds', 'Austin'])[n % 4 + 1], (array['DE', 'FR', 'GB', 'US'])[n % 4 + 1] from generate_series(1, 60) n;

create table reasons (code smallint primary key, text_en text not null, text_de text not null, needs_photo boolean not null, active boolean not null);
insert into reasons values (10, 'Damaged in transit', 'Transportschaden', true, true), (20, 'Defect', 'Defekt', true, true), (30, 'Wrong item', 'Falscher Artikel', false, true), (40, 'Not needed', 'Nicht gebraucht', false, true),
  (50, 'Too late', 'Zu spät', false, true), (60, 'Other', 'Sonstiges', false, true), (70, 'Test', 'Test', false, false), (80, 'Migrated', 'Übernommen', false, false);

-- The codes of the system before this one, and what they are called now. No key, no comment
create table "RETGRUND_ALT" ("KZ" text, "TXT" text, "NEU" smallint);
insert into "RETGRUND_ALT" values ('TS', 'TRANSPORTSCH.', 10), ('DF', 'DEFEKT', 20), ('FA', 'FALSCHER ART.', 30), ('NG', 'NICHT GEBR.', 40), ('SP', 'VERSPAETET', 50), ('SO', 'SONST.', 60);

create table teams (id integer primary key, name text not null, lead integer);
insert into teams values (1, 'Returns North', 1), (2, 'Returns South', 5), (3, 'Fraud desk', 9);

create table agents (id integer primary key, login text not null unique, full_name text not null, email text not null, team_id integer not null references teams, left_on date);
comment on table agents is 'People at the returns desk';
insert into agents select n, 'desk' || lpad(n::text, 2, '0'), (array['Alex', 'Bo', 'Charlie', 'Dana', 'Eli', 'Finn', 'Gray', 'Harper', 'Indigo'])[n] || ' Example', 'desk' || n || '@stockly.test', (array[1, 1, 1, 1, 2, 2, 2, 3, 3])[n], case when n = 7 then date '2026-09-30' end from generate_series(1, 9) n;

create table requests (rma text primary key, cust_no text not null references customers, shipment_ref text, reason_code smallint not null, status text not null check (status in ('open', 'received', 'inspected', 'decided', 'closed')), channel text not null, opened_at timestamptz not null, opened_by integer, closed_at timestamptz);
comment on table requests is 'A customer wants to send goods back';
comment on column requests.opened_by is 'Who opened it at the desk. Empty when the customer did it on the web';
insert into requests
  select 'RMA-26' || lpad(n::text, 4, '0'), case when n = 13 or n = 77 then 'cus-' || 1006 + n % 7 else s.customer_no end,
    case n when 13 then null when 77 then null when 50 then 'sh-000051' when 90 then 'SH-000999' else s.id end, (n % 6 + 1) * 10,
    case when n <= 60 then 'closed' when n <= 70 then 'decided' when n <= 80 then 'inspected' when n <= 95 then 'received' else 'open' end,
    (array['web', 'mail', 'phone'])[n % 3 + 1], timestamptz '2026-06-01 08:00+00' + n * interval '37 hours', case when n % 3 <> 0 then n % 9 + 1 end, case when n <= 60 then timestamptz '2026-06-12 08:00+00' + n * interval '37 hours' end
  from generate_series(1, 120) n join shipments s on s.id = 'SH-' || lpad((n * 7 % 100 + 1)::text, 6, '0');

create table request_items (rma text not null references requests, pos smallint not null, article text not null, qty integer not null, unit_price numeric(12, 2) not null, currency char(3) not null, primary key (rma, pos));
insert into request_items select 'RMA-26' || lpad(n::text, 4, '0'), pos, 'SKU-' || 1001 + (n * 3 + pos) % 40, 1 + n % 4, ((n * 733 + pos * 91) % 20000 + 199) / 100.0, 'EUR' from generate_series(1, 120) n, generate_series(1, 2) pos where pos = 1 or n % 2 = 0;

create table grades (grade char(1) primary key, label text not null, resellable boolean not null);
insert into grades values ('A', 'As new', true), ('B', 'Opened, complete', true), ('C', 'Can be repaired', false), ('D', 'Scrap', false);

create table inspections (id integer primary key, rma text not null, pos smallint not null, inspected_at timestamptz not null, inspected_by text not null, grade char(1) not null references grades, photos smallint not null, note text);
comment on table inspections is 'What somebody in the warehouse saw when the goods came back';
insert into inspections
  select row_number() over (order by n, pos), 'RMA-26' || lpad(n::text, 4, '0'), pos, timestamptz '2026-06-06 09:00+00' + n * interval '37 hours', (array['member@acme.test', 'editor@acme.test', 'lee@stockly.test', 'sam@stockly.test'])[n % 4 + 1], chr(65 + (n + pos) % 4), (n + pos) % 5, case when n = 33 then 'Box was open' end
  from generate_series(1, 80) n, generate_series(1, 2) pos where pos = 1 or n % 2 = 0;

create table decisions (rma text primary key references requests, outcome text not null, amount numeric(12, 2), currency char(3), decided_at timestamptz not null, decided_by integer not null references agents, second_person integer);
comment on table decisions is 'One decision for each request: credit, replace, repair or reject';
insert into decisions
  select 'RMA-26' || lpad(n::text, 4, '0'), (array['credit', 'replace', 'repair', 'reject'])[n % 4 + 1], case when n % 4 = 0 then n * 9.5 + 12 end, case when n % 4 = 0 then 'EUR' end, timestamptz '2026-06-08 10:00+00' + n * interval '37 hours', n % 8 + 1, case when n % 4 = 0 and n * 9.5 + 12 > 150 then (n + 3) % 8 + 1 end
  from generate_series(1, 70) n;

create table credit_notes (no text primary key, rma text not null, amount numeric(12, 2) not null, currency char(3) not null, booked_on date not null, ledger_id text not null);
comment on column credit_notes.ledger_id is 'The number of the credit note in the finance system';
insert into credit_notes select 'CN-' || 500 + row_number() over (order by d.rma), d.rma, d.amount, d.currency, d.decided_at::date + 2, 'crn-' || 2000 + row_number() over (order by d.rma) from decisions d where d.outcome = 'credit';
insert into credit_notes values ('CN-520', 'RMA-260004', 5.00, 'EUR', '2026-07-01', 'crn-2020');

create table replacements (id integer primary key, rma text not null references requests, shipment_id text not null, sent_on date not null);
insert into replacements select row_number() over (order by d.rma), d.rma, 'SH-' || lpad((right(d.rma, 4)::int * 11 % 100 + 1)::text, 6, '0'), d.decided_at::date + 1 from decisions d where d.outcome = 'replace';
-- Two of them went out as a favour, before anybody had decided
insert into replacements values (31, 'RMA-260101', 'SH-000012', '2026-11-20'), (32, 'RMA-260105', 'SH-000056', '2026-11-27');

create table workshops (id integer primary key, name text not null, city text not null, vat text);
insert into workshops select n, (array['Repair House', 'Tool Clinic', 'Second Life', 'Own workshop'])[n] || ' Example', (array['Hamburg', 'Lyon', 'Bremen', 'Hamburg'])[n], (select vat_number from suppliers where id = (array[1, 3, 5, null])[n]) from generate_series(1, 4) n;

create table repairs (id integer primary key, rma text not null, pos smallint not null, workshop_id integer not null references workshops, cost numeric(12, 2) not null, started_on date not null, done_on date, foreign key (rma, pos) references request_items (rma, pos));
insert into repairs select row_number() over (order by d.rma), d.rma, 1, right(d.rma, 4)::int % 4 + 1, right(d.rma, 4)::int * 1.7 + 8, d.decided_at::date + 3, case when right(d.rma, 4)::int < 60 then d.decided_at::date + 12 end from decisions d where d.outcome = 'repair';
insert into repairs values (40, 'RMA-260102', 1, 4, 22.50, '2026-11-24', null);

create table supplier_claims (claim_no text primary key, supplier_id integer not null references suppliers (id), po_id integer not null, article text not null references products (sku), amount numeric(12, 2) not null, currency char(3) not null, status text not null, opened_on date not null);
comment on table supplier_claims is 'What the company wants back from a supplier for goods with a defect';
insert into supplier_claims select 'CL-' || lpad(k::text, 3, '0'), k % 12 + 1, k % 12 + 12 * (k % 5), 'SKU-' || 1001 + k * 9 % 40, k * 61.2, 'EUR', (array['draft', 'sent', 'accepted', 'refused'])[k % 4 + 1], date '2026-07-01' + k * 5 from generate_series(12, 36) k;

create table claim_requests (claim_no text not null references supplier_claims, rma text not null references requests, primary key (claim_no, rma));
insert into claim_requests select 'CL-' || lpad(k::text, 3, '0'), 'RMA-26' || lpad((k * m)::text, 4, '0') from generate_series(12, 36) k, generate_series(1, 2) m where m = 1 or k % 5 = 0;

create table status_log (id bigint generated always as identity primary key, rma text not null, old_status text, new_status text not null, at timestamptz not null, by_login text not null);
comment on column status_log.by_login is 'The login of the person, or "system" when a program did it';
insert into status_log (rma, old_status, new_status, at, by_login)
  select r.rma, case when k > 1 then (array['open', 'received', 'inspected', 'decided', 'closed'])[k - 1] end, (array['open', 'received', 'inspected', 'decided', 'closed'])[k], r.opened_at + (k - 1) * interval '3 days', case when k = 5 then 'system' else 'desk' || lpad(((right(r.rma, 4)::int + k) % 9 + 1)::text, 2, '0') end
  from requests r, generate_series(1, 5) k where k <= array_position(array['open', 'received', 'inspected', 'decided', 'closed'], r.status) order by r.rma, k;

create table attachments (id integer primary key, belongs_to text not null, ref text not null, file_name text not null, added_at timestamptz not null);
comment on column attachments.ref is 'The number of the request or of the inspection, as belongs_to says';
insert into attachments select n, case when n % 3 = 0 then 'inspection' else 'request' end, case when n % 3 = 0 then n::text else 'RMA-26' || lpad((n % 80 + 1)::text, 4, '0') end, 'photo-' || n || '.jpg', timestamptz '2026-06-07 12:00+00' + n * interval '31 hours' from generate_series(1, 90) n;

grant usage on schema service to stockly_reader, stockly_writer;
grant select on all tables in schema service to stockly_reader, stockly_writer;
analyze segments, customers, customer_addresses, reasons, "RETGRUND_ALT", teams, agents, requests, request_items, grades, inspections, decisions, credit_notes, replacements, workshops, repairs, supplier_claims, claim_requests, status_log, attachments;
