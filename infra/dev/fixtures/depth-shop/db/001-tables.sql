-- Each service keeps its records in tables of its own. A record is one JSON document with an id.
create table products    (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table stock       (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table baskets     (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table vouchers    (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table orders      (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table returns     (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table requests    (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table counters    (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table payments    (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table cards       (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table accounts    (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table emails      (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table sessions    (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table reset_links (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table messages    (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
create table growers     (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp());
