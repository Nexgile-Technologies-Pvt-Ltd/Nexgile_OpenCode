# Databases of a company

An agent reads the databases of a company where they are, live, and changes nothing in them. This page says how an administrator prepares a database, what a package writes for a read, and what an agent gets. The code is in `packages/agent-runtime/src/connectors/sql`.

The rules that make this safe do not depend on a model:

- A read stands in the package: a table with its columns and conditions, or a query that a person wrote. A model chooses only values, and each value goes to the database beside the text of the query, never in it.
- Each read is a read-only transaction that is taken back at its end. The database itself refuses to write.
- The database ends a read after 5 seconds. A read of an agent gives at most as many rows as the package says, and at most 4 MB.
- An account for which no rule of the database holds, such as a superuser, is refused.

## Prepare a PostgreSQL database

Make an account that can only read, and only what agents may see. A column that agents must not see is not granted:

```sql
create role agent_reader login password '…';
grant usage on schema sales to agent_reader;
grant select (order_no, buyer, amount, status) on sales.orders to agent_reader;
```

The connection is encrypted, and the certificate of the database is checked. A certificate of the company's own authority stands in the settings.

```yaml
system: postgresql
host: db.internal.example.com
port: 5432                     # without it, 5432
database: sales
user: agent_reader
ca: |                          # only for a company's own certificate authority
  -----BEGIN CERTIFICATE-----
person_setting: app.person     # without it, nexgile.person
time_zone: Europe/Berlin       # the zone of times that are kept without one
at_once: 5                     # reads at the same time; the others wait
```

- The password is no part of the settings. It is read again for each read, so a changed one works at once.
- `tls: off` is for a database on the same machine. Then nothing is encrypted, also not the password.
- The check of a connection tells an administrator when the account can change data, or when rules about rows do not hold for it.

## Reads in the name of a person

When an agent answers a person, it must see only what this person may see. The database decides this, not the model. A read says in the package how, and without it such a read is refused:

| In the call | What it means |
| --- | --- |
| `person: row_rules` | The database has rules about its rows. It gets the person as a setting for this one read. When no rule is active for the account, the read is refused |
| `person: { column: owner }` | The column that holds the person. Only rows with this person are given |
| `person: in_query` | The query names the person itself, as `:for_person` |

A rule on PostgreSQL:

```sql
alter table sales.tickets enable row level security;
create policy own_tickets on sales.tickets for select to agent_reader
  using (owner = current_setting('app.person', true));
```

The setting is gone with the end of the read. The next read, of another person, begins without it.

A view reads its tables with the rights of its owner, for whom the rules about rows often do not hold. Make it with `security_invoker = true` (PostgreSQL 15 or later), or let the view itself compare with `current_setting('app.person', true)`. A read with `row_rules` of another view, of a materialized view or of a table without an active rule is refused. In a query, one table with an active rule is enough, because a table of countries needs none: who writes the query looks at the others.

## What an agent gets

- Each answer has the time when it was read.
- Amounts and numbers with a point are texts with every digit, such as `"5000.01"`. Whole numbers are numbers as long as JSON holds them exactly.
- Times have a zone. The database keeps some without one: then the zone of the connection is taken, and an hour that comes twice in a year is said in a note.
- What JSON cannot hold, such as `NaN`, `infinity` or a file, is left out with a note. It never becomes a zero.
- No rows is an answer ("nothing was found") and no mistake.
- A database that is a copy says how far it is behind, when it knows it. For other copies the package says it with `behind: 10m`.

A mistake never holds a value from the database or a password. A table that has a new name is `no_table` with the name that was asked for.
