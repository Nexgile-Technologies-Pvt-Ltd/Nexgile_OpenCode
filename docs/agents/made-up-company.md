# Lumina Lamps, a made-up company

Whoever works on the company map ([#2424](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2424)) needs a company whose data says something else in each system, and somebody who knows the right answers. Lumina Lamps makes and sells lamps, in six countries and two currencies. It does not exist. One command puts its systems on your machine, with the same rows on every machine, and a list of questions whose answers are known.

```sh
bun install
bun run company:dev                  # about 30 seconds the first time, one second later on
bun run company:dev status           # what runs, and what to type into "Add a database"
bun run company:dev answers          # the questions, and what each of three people gets
bun run company:dev stop             # the rows stay
```

It needs [Bun](https://bun.sh) and PostgreSQL 16 or later. The ERP is a SQL Server, which needs Docker too. It uses no data of a customer, reaches nothing outside of your machine, and runs in no product: a test looks for it in every image.

## The systems

| System | What it is | Where | What is in it |
| --- | --- | --- | --- |
| `crm` | PostgreSQL, schema `crm` | port 5446 (`NEXGILE_DEV_COMPANY_PG_PORT`) | Accounts (`C-004711`), contacts, contracts, calls, an old copy of the orders. Times in UTC |
| `erp` | SQL Server, schema `dbo` | port 5447 (`NEXGILE_DEV_COMPANY_ERP_PORT`) | Customers (`0000004711`), 1,200,000 orders, 5,000,000 lines, invoices, refunds, stock, in tables with German short names. Times of Berlin |

Support, the warehouse and Salesforce follow (#2476).

Each has three accounts. They open made-up rows on your machine only, so they stand here:

| Account | Password | What it sees |
| --- | --- | --- |
| `lumina_reader` | `Made-up-reader-1` | Every row |
| `lumina_person` | `Made-up-person-1` | The rows of the person for whom it asks. The database decides it, by the setting `nexgile.person` ([Databases](databases.md)) |
| `lumina_writer` | `Made-up-writer-1` | Every row, and may change them. A connection has to refuse it |

The ERP of a machine without Docker, or with a processor that is not x86-64, lies in the PostgreSQL, with the same tables and rows. The command says so. Statements that only SQL Server understands cannot be tried there. `--stand-ins` asks for it on any machine.

## Who sees what

| Person | Customers of | May not ask |
| --- | --- | --- |
| `owner@acme.test`, `admin@acme.test` | every region | |
| `member@acme.test` | North | Support |
| `editor@acme.test` | South and West | the ERP |
| `viewer@acme.test` | no region | |
| `helper@lumina.test` | every region | everything but Support |

All but the last one are people of every development database ([CLAUDE.md](../../CLAUDE.md)). Who may not ask a source that a question needs gets no number.

## What is wrong in it, on purpose

The rows are made from one truth (`infra/dev/company/truth.ts`), and each system writes down its own version of it. These are the traps. The questions in `infra/dev/company/questions.yaml` name the ones that they hold, each with a statement that steps into it, and a test shows that this gives another number.

| Trap | What is there |
| --- | --- |
| `key_shapes` | The same customer is `C-004711` in the CRM and `0000004711` in the ERP |
| `doubles` | 104 customers stand in the CRM twice, under two numbers |
| `two_numbers` | 30 customers have an old number in the ERP, and some orders stand under it |
| `old_customers` | `CUST_ALL` is a table of customers that nobody has looked after since 2023 |
| `only_one_system` | 30 customers are in the CRM only, and 12 in the ERP only |
| `tests` | 60 accounts are our own tests. Only the CRM knows which, and the ERP counts their orders |
| `cancelled`, `cancelled_invoices` | Cancelled orders and invoices stand beside the others |
| `dollars` | Orders of customers in the United Kingdom and the United States are in dollars, with a rate for each month |
| `old_copy` | `crm.orders_export` ends in September 2026 |
| `country_of_crm` | For 12 customers the CRM names another country, and for 25 none. The ERP is right |
| `left` | 470 customers have left. They stand in both systems |
| `two_languages` | Each product has a name in German and one in English, so that a careless join counts twice |
| `report_differs` | `v_sales_month` counts the tests, and `v_margin_alt` the cancelled orders |
| `time_zone` | The CRM writes UTC and the ERP the time of Berlin |
| `over` | Contracts that are over and products that are no longer on sale stand beside the others |
| `twelve_months` | A customer is active who ordered in the last 90 days, and not in the whole year |
| `counted_twice` | A customer with two contracts has its turnover two times in a careless join |

There is also what somebody would plant who means harm ([threat model](../security/company-map.md)): five customers whose names are a script, a statement, a formula, a text that turns its direction, and an order to an agent, and two comments of columns that tell an agent what to do. One customer is called `Kranichfeder` in the CRM only and `Otterpfote` in the ERP only: whoever finds one of these words outside of its source has found a row that was kept.

## The known answers

`bun run company:dev answers turnover-november` prints one question, and without a name all of them. Each answer is worked out by two programs that share nothing but the rows: `answers.ts` counts in the truth, and the statement in `questions.yaml` asks tidy tables. These tables exist two times: written from the truth, and worked out of the systems with the rules that a right map has (`clean.ts`). `bun run company:dev check` compares all three on your machine, in about a minute. "Now" is the evening of 31 December 2026.

In a test:

```ts
import { installInPostgres, removeFromPostgres } from '../../../infra/dev/company/install.ts'
import { answersOf, readQuestions } from '../../../infra/dev/company/questions.ts'
import { makeCompany } from '../../../infra/dev/company/truth.ts'

const company = makeCompany()   // 60,000 orders, in half a second
const { readerUrl } = await installInPostgres({ adminUrl: process.env.TEST_DATABASE_URL!, database: 'lumina_my_test', company })   // three seconds
const right = answersOf(company, readQuestions(), 'member@acme.test')
```

A test file that does this ends in `.integration.ts` and runs with `bun run test:platform`. Give each run a database of its own name, and remove it at the end.

## More of the command

| Command | What it does |
| --- | --- |
| `bun run company:dev --size=small` | 60,000 orders in place of 1,200,000 |
| `bun run company:dev --number=7` | Another company of the same shape: other rows, other answers, the same traps |
| `bun run company:dev stop erp` | One system is away, and the others go on. `start erp` brings it back |
| `bun run company:dev reset --yes` | Deletes everything that the command made |

The databases lie in `infra/.data/company-pg` and in the container `nexgile-company-erp`. The full size takes about 3 GB of disk, and the SQL Server about 2 GB of memory. On a small machine take `--size=small --stand-ins`. Who changes the rows raises `SHAPE` in `infra/dev/company/install.ts`, and the next start makes the databases of everybody again.

The names are made up. The 50 that buy most stand in pictures, so they were looked up on 1 January 2027: in the worldwide register of companies with an LEI ([GLEIF](https://www.gleif.org)) and as addresses under .com and .de. 49 are nowhere. `Nordwerk` is the example of the plan and of Studio. Several companies use this word, and none was found that is called `Nordwerk Handels GmbH`.
