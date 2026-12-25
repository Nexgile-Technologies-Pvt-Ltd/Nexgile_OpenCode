# The agent stack on your machine

`bun run agents:dev` starts everything that an agent needs on one machine: the Runtime with a database of its own, made-up business systems that an agent can read and change, a made-up database of a company, a scripted model, a sign-in page with test people, and the console. It needs Bun and an installed PostgreSQL 16 or later. It needs no Docker, no shared database, no customer's system, no paid model and no internet.

```sh
bun install
bun run agents:dev --detach     # starts everything and returns when it answers (a few seconds)
bun run agents:dev status       # what answers now; ends with 1 when a part is down
bun run agents:dev stop         # stops what the start left running, and nothing else
bun run agents:dev reset --yes  # stops it, and deletes its database, its key and its logs
```

Without `--detach` the command stays in the foreground until Ctrl+C. A second start says that it runs already and starts nothing.

| Part | Address | What it is |
| --- | --- | --- |
| Runtime | http://127.0.0.1:4150 | `apps/agent-runtime`, the real program ([runtime.md](runtime.md)). `/health/ready` says whether it works, `/api/v1` is its API |
| Made-up business systems | http://127.0.0.1:4151 | `infra/dev/fake-business.ts`. `/_dev` says what is there |
| Scripted model | http://127.0.0.1:4152/v1 | `infra/dev/fake-llm.ts`: speaks like the API of OpenAI, takes no key, and answers what a test tells it |
| Sign-in | http://127.0.0.1:4153 | The development sign-in of the cloud stack (`apps/platform-api/scripts/dev-oidc.ts`): a page that lists the test people, without a password |
| Console | http://127.0.0.1:5182 | `apps/agent-console` in Vite's development mode: sign in here ([console.md](console.md)). It passes `/api`, `/sign-in` and `/sign-out` on to the Runtime |
| PostgreSQL | 127.0.0.1:5443 | A cluster of its own in `infra/.data/agents-pg`, with the Runtime's database `agent_runtime` and the made-up database `stockly` ([below](#stockly-a-made-up-database)) |

Everything listens on `127.0.0.1` only and holds made-up data only.

## What it never touches

- **No shared environment.** The command never reads `infra/dev/staging-db.env`. Of `infra/.env.local` it reads the ports below and nothing else. A part that it starts gets no address of a database and no setting of platform-api from your shell, so a shell that was prepared for staging or for `bun run local:dev` sends nothing there.
- **No database on another machine.** You may give the Runtime a database of your own in `AGENTS_DATABASE_URL` (the program's login) and `AGENTS_DATABASE_OWNER_URL` (the owner's login). Both must be on `127.0.0.1`, `localhost` or `[::1]`. Any other host is refused, and so is an address with a parameter that can name another server (`host`, `hostaddr`, `port`, `service`, `servicefile`). The message names the host and never the rest of the value.
- **No run outside development.** With `NEXGILE_ENV=staging` or `NEXGILE_ENV=production` the command and the made-up systems refuse to start.

## The Runtime

At each start the command writes the Runtime's settings to `infra/.data/agents-runtime.yaml` and starts `apps/agent-runtime/src/main.ts run --settings` with it. To change a setting, change `runtimeSettings` in `scripts/agents-dev.ts`.

- **Two logins**, as [database.md](database.md) asks: `nexgile` owns the database and brings its tables up to date at each start, and `agent_runtime_program` is the Runtime's own login, which may not change a table. The cluster asks nobody for a password, and takes connections from this machine only.
- **The key** that encrypts what the Runtime keeps hidden is made on your machine at the first start, in `infra/.data/agents-runtime.key`. It is in no repository. `reset --yes` deletes it together with the database that it belongs to.
- **Emails** of the inbox become files in `infra/.data/agents-mail`. Large values lie in `infra/.data/agents-objects`.
- **Two areas**, with the test people of `infra/dev/seed/users.json`, so that the wall between areas can be tried:

| Area | administrator | operator | builder | approver | auditor | Other roles |
| --- | --- | --- | --- | --- | --- | --- |
| `finance` | `owner@acme.test`, `admin@acme.test` | `admin@acme.test` | `editor@acme.test`, `member@acme.test` | `owner@acme.test`, `admin@acme.test` | `viewer@acme.test` | `finance-lead`: `owner@acme.test` |
| `support` | `owner@globex.test` | `owner@globex.test` | `member@globex.test` | `owner@globex.test` | `viewer@globex.test` | none |

To sign in, open the console at http://127.0.0.1:5182 and pick a person. The Runtime sends the browser to the sign-in page on port 4153 and takes the person back with the roles of the table. The console's address is the `address` of the Runtime's settings, so links in emails lead there, and a change that a page of another address sends is refused. A person of one area gets 404 for the other area. The settings name the client of the sign-in as that one prints it at its start, and its secret reaches the Runtime through the environment of its process, not through the file.

## The made-up business systems

One program on port 4151 plays the systems of a company. Nothing in it is a real company, person or account. It keeps everything in memory: a new start, or `POST /_dev/reset`, brings back what it starts with.

### Ledgerly, a made-up finance system

A REST API at `http://127.0.0.1:4151/ledgerly` with customers, invoices, refunds and supplier records. Its description in OpenAPI 3.1 is at `/ledgerly/openapi.json`, and `GET /_dev` lists its made-up sign-ins: two API keys (one may only read), a name with a password, and an OAuth client whose tokens last 300 seconds.

A refund can be booked on two routes, and that is on purpose:

| Route | Key | What a second call with the same content does |
| --- | --- | --- |
| `POST /ledgerly/refunds` | The header `Idempotency-Key` is required | Answers the first refund again, with `Idempotent-Replayed: true`. The same key with other content is refused with 409 |
| `POST /ledgerly/invoices/{invoiceId}/refund` | None | Books a second refund. This route also answers 200 with `ok: false` when it refuses |

```sh
# LEDGERLY_KEY: the made-up key of the clerk, as GET /_dev lists it
curl -X POST http://127.0.0.1:4151/ledgerly/refunds \
  -H "X-Api-Key: $LEDGERLY_KEY" -H 'Idempotency-Key: refund-1' -H 'Content-Type: application/json' \
  -d '{"invoiceId":"inv-1001","amount":"10.00","currency":"EUR","reason":"damaged"}'
```

Amounts are texts with two decimal places (`"10.00"`), never numbers. A refund has a `journalNumber` of 19 digits, which is more than a JavaScript number holds: a client that reads it as a number loses its last digits.

### Faults on request

A test asks for a fault for the next calls, and the made-up systems behave like a business system on a bad day:

```sh
curl -X POST http://127.0.0.1:4151/_dev/faults -H 'Content-Type: application/json' \
  -d '{"fault":"lost_answer","times":1,"system":"ledgerly","method":"POST","path":"/refunds"}'
```

| Fault | Is the work done? | What the caller gets |
| --- | --- | --- |
| `slow` | Once, when the call arrives | The usual answer, after `ms` milliseconds |
| `lost_answer` | Once | Nothing: the connection is closed |
| `late` | Once, `after_ms` milliseconds later (5000 when it is not given) | 504 at once |
| `twice` | Twice, as if the call arrived two times | The usual answer of the first time |
| `error_500` | No | 500 |
| `limit_429` | No | 429 with `Retry-After` (`retry_after` seconds, 2 when it is not given) |
| `wrong_shape` | Once | 200 with a body of another shape (`as`: `json`, `text` or `broken_json`) |

An order holds for the next `times` calls that match its `system`, `method` and `path` (each may be left out), and orders are used in the order in which they were given. `GET /_dev/faults` shows the orders that wait, `DELETE /_dev/faults` takes them back, and `POST /_dev/settle` does the work of every late call now, so that no test has to wait five seconds.

### The true state

`GET /_dev/state` shows everything that is in the systems now, and what still waits. A test compares it with what an agent said: after `lost_answer` the agent got no answer, and the refund is in the state all the same. `GET /_dev/calls` lists the last 500 calls with the fault that each met.

### A world for each test

Tests that run side by side must not see each other. `POST /_dev/worlds` makes all systems once more, below an address of its own, with their own state, faults and calls:

```sh
curl -X POST http://127.0.0.1:4151/_dev/worlds -H 'Content-Type: application/json' \
  -d '{ "start": { "ledgerly": { "customers": [{ "id": "cus-1" }], "invoices": [{ "id": "inv-1", "customerId": "cus-1", "total": "120.00" }] } } }'
# { "id": "…", "url": "http://127.0.0.1:4151/_worlds/…", "urls": { "ledgerly": "http://127.0.0.1:4151/_worlds/…/ledgerly" } }
```

- A system that `start` does not name begins as always. In one that it names, a list that is left out is empty. A field that is left out gets a plain value (`EUR`, `paid`), and a row that the system could not hold is refused with a sentence.
- All commands of `/_dev` are there again below `url`, for this world alone: `<url>/_dev/faults`, `<url>/_dev/state`, `<url>/_dev/settle`.
- `DELETE /_dev/worlds/<id>` takes it away. There are at most 1,000.

## Stockly, a made-up database

Stockly is the database of a made-up company that keeps tools in four warehouses, as a customer's own database looks after twenty years: tables with keys and comments, tables that point to others without saying so, names that nobody explains, rights for each row, and data that is wrong on purpose. It is the database `stockly` in the cluster of the command. Nothing in it is a real company, person or account.

```sh
psql "postgres://stockly_reader@127.0.0.1:5443/stockly" -c "select * from v_low_stock"
```

Each start of `agents:dev` sets Stockly back to what it starts with, as it does with the made-up business systems. So what a test or a person changed is gone after a new start, and the lists below stay true.

| Login | What it may do |
| --- | --- |
| `stockly_reader` | Read, and nothing else: no change of a row, no new table, no temporary table. It may not read the table `payroll` and not the column `suppliers.bank_account`. Of `stock_moves` it sees only the rows of one person's warehouse (below) |
| `stockly_writer` | Change rows and make tables. It is the example of an account with more rights than a reader needs |
| `stockly_owner` | Owns every table. No program of an agent uses it |

The cluster asks nobody for a password. For a cluster that does, each login has a made-up password in `STOCKLY_LOGINS` of `infra/dev/fake-business/stockly.ts`.

The two databases of the cluster are closed to each other: only these three logins connect to `stockly`, and only the Runtime's login connects to `agent_runtime`. So a program reaches Stockly as it reaches a customer's database: with a connection that names one of Stockly's logins. The administrator of the cluster, `nexgile`, connects to both. A login that you make yourself needs `grant connect on database stockly to <login>`.

**Rights for each row.** The reader sees a row of `stock_moves` only when the setting `stockly.person` of its session names a person of the table `staff`, and the row is of that person's warehouse. Without the setting it sees no row. Stockly believes the setting, as many databases believe the program that connects: a query that may call `set_config` can name another person, so a program that runs queries it did not write has to prevent that itself. A program sets it for one transaction:

```sql
begin read only;
set local stockly.person = 'member@acme.test';
select count(*) from stock_moves;   -- 150, the moves of WH-01. owner@acme.test sees all 600, viewer@acme.test none
commit;
```

**What is in it.** 22 tables and views in two schemas:

| What | Where |
| --- | --- |
| Tables with a key, foreign keys and comments | `warehouses`, `categories`, `products`, `suppliers`, `supplier_prices`, `stock_levels`, `stock_moves`, `staff`, `payroll`, `purchase_orders`, `purchase_order_lines`, `shipments`, `returns`, `valuations` |
| Tables without a foreign key, where the columns point to other tables all the same | `shipment_lines` (no key at all), `returns`, `"T_LAGPL"` (the storage places of an older system, with names such as `MATNR`), `"Inventur Zählung"` (a count by hand, with spaces, umlauts and a column `"order"`) |
| A link of two columns together | `stock_moves` to `stock_levels` (declared), `"Inventur Zählung"` to `stock_levels` (not declared) |
| A link by a number that is not the key | `supplier_prices.vat_number` to `suppliers.vat_number` |
| A table without rows | `price_changes` |
| A view, and a view on that view | `v_stock`, `v_low_stock` |
| A second schema with the same table names | `archive.shipments`, `archive.shipment_lines` |
| Columns that point into another system | `shipments.customer_no` and `shipments.invoice_no` are the ids of a customer and an invoice of Ledgerly, and the customer is the customer of that invoice |
| A column that means two things | `suppliers.type`: 1 is a person, 2 is a company |
| Values that are right and hard to read | An amount with 30 digits, `NaN`, `Infinity`, a time that is `infinity`, days before 1900, bytes (`STOCKLY_ODD`) |

**What is true about it** stands as lists in `infra/dev/fake-business/stockly.ts`, for a test to hold its result against: `STOCKLY_OBJECTS` (each table and view with its rows, its declared key and the columns that identify a row in truth), `STOCKLY_LINKS` (each link that is true, declared or not, with the number of rows that find a partner), `STOCKLY_OUTSIDE` (the columns that point to Ledgerly), `STOCKLY_TWO_MEANINGS`, `STOCKLY_ODD`, `STOCKLY_MOVES_SEEN` (how many moves each person sees) and `STOCKLY_WRONG`, the wrong things that were planted:

| Id | What is wrong |
| --- | --- |
| `lines-without-shipment` | 3 of the 300 rows of `shipment_lines` name a shipment that does not exist. The link is right for 99 of 100 rows |
| `lines-without-product` | 3 rows of `shipment_lines` name a product that does not exist: an unknown number, one in small letters, one with a space in front |
| `returns-without-shipment` | 2 returns name a shipment that does not exist |
| `line-twice` | One line of a shipment is there twice, with two quantities: nothing identifies a row of `shipment_lines` |
| `supplier-twice` | Two suppliers are one company with one VAT number, so 6 prices find two suppliers |
| `no-bar-codes` | `products.ean` is empty for 38 of 40 products |
| `description-is-name` | `products.description` is the name again, in every row |
| `old-storage-places` | The newest row of `"T_LAGPL"` is three years older than the newest day of the other data, 20 December 2026 (`STOCKLY_DAY`) |

`infra/dev/__tests__/stockly.test.ts` measures every entry of these lists in a real PostgreSQL, and searches the database for wrong things of these kinds that are not on the list.

**In a test of your own**, install it in a database of your test cluster. The database must be Stockly's alone, because an install replaces the schemas `public` and `archive`. A database with other tables in them is refused, and so is a database that is not on this machine:

```ts
import { installStockly, stocklyUrl, STOCKLY_LINKS } from '../../../infra/dev/fake-business/stockly.ts'

await installStockly('postgres://postgres@127.0.0.1:5433/my_stockly')        // with a login that may make logins and schemas
const reader = stocklyUrl('postgres://postgres@127.0.0.1:5433/my_stockly', 'reader')
```

`bun infra/dev/fake-business/stockly.ts --install <address>` does the same from a shell, and `--print` prints the SQL.

## Ports, and two clones on one machine

| Port | Variable |
| --- | --- |
| 4150 | `NEXGILE_DEV_AGENT_RUNTIME_PORT` |
| 4151 | `NEXGILE_DEV_BUSINESS_PORT` |
| 4152 | `NEXGILE_DEV_AGENTS_LLM_PORT` |
| 4153 | `NEXGILE_DEV_AGENTS_SIGN_IN_PORT` |
| 5182 | `NEXGILE_DEV_AGENT_CONSOLE_PORT` |
| 5443 | `NEXGILE_DEV_AGENTS_PG_PORT` |

The shell comes first, then `infra/.env.local`, then the port of the table. When a port is taken, the command says which one and prints the settings for a second clone, ready to copy:

```sh
NEXGILE_DEV_AGENT_RUNTIME_PORT=4250 NEXGILE_DEV_BUSINESS_PORT=4251 NEXGILE_DEV_AGENTS_LLM_PORT=4252 NEXGILE_DEV_AGENTS_SIGN_IN_PORT=4253 NEXGILE_DEV_AGENT_CONSOLE_PORT=5282 NEXGILE_DEV_AGENTS_PG_PORT=5543 bun run agents:dev --detach
```

`stop` and `status` know the ports of the start that they belong to: they need the variables only for a new start. Each clone stops only what it started itself.

## When something is wrong

| What you see | What to do |
| --- | --- |
| `PostgreSQL is not installed` | Install PostgreSQL 16 or later. No server has to run: the command starts its own. It looks on `PATH` and in the usual folders of Windows, macOS and Linux |
| `PostgreSQL 15 is installed, and agents:dev needs 16 or later` | Install a newer one beside it |
| `port … is in use` | Stop what listens there, or give this clone other ports (above) |
| `PostgreSQL does not run as root, and this machine has no user postgres` | As root (a cloud session, a container), the cluster runs as the user `postgres`. Make that user, or run the command as another user |
| `the user postgres cannot reach the folder …` | Name a folder that it can reach: `NEXGILE_DEV_AGENTS_PG_DIR=/var/tmp/nexgile-agents-pg` |
| `the cluster in … belongs to the user with the number …` | Somebody ran the command once as another user or as root. Run it as that user, or let that user delete the cluster with `reset --yes` |
| `The PostgreSQL of agents:dev was not stopped in order last time` | Nothing. The machine was switched off while the cluster ran, and PostgreSQL repairs its data from its log |
| `the cluster in … was made by PostgreSQL 16, and this machine now has PostgreSQL 17` | `bun run agents:dev reset --yes`, then start again |
| `Stockly, the made-up database, could not be installed … tables in the schemas public and archive that are not Stockly's` | The database `stockly` of this cluster is Stockly's alone, and each start replaces it. Move your tables to a database of another name, or delete the cluster with `reset --yes` |
| `status` shows `down` for Stockly while the rest is up | The stack was started before Stockly came. `bun run agents:dev stop`, then start again |
| A part `did not answer in 60 seconds` or `ended with code …` | The message has the last lines of its log. The logs are `infra/.data/logs/agents-<part>.log` |

`reset` without `--yes` deletes nothing and lists what it would delete. It deletes the folder of the cluster only when it is a cluster of PostgreSQL or is empty.

## What is not there yet

These come with the next parts of [#1357](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1357): Servicely (a made-up service desk) and the example package `packages/agent-runtime/examples/refund`.
