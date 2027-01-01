# Lumina Lamps, a made-up company

Whoever works on the company map ([#2424](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2424)) needs a company whose data says something else in each system, and somebody who knows the right answers. Lumina Lamps makes and sells lamps, in six countries and two currencies. It does not exist. One command puts its systems on your machine, with the same rows on every machine, and a list of questions whose answers are known.

```sh
bun install
bun run company:dev                  # about 40 seconds the first time, one second later on
bun run company:dev status           # what runs, and what to type into "Add a database"
bun run company:dev answers          # the questions, and what each of three people gets
bun run company:dev check            # works every answer out again in the databases
bun run company:dev stop             # the rows stay
```

It needs [Bun](https://bun.sh) and PostgreSQL 16 or later. The ERP is a SQL Server and Support a MySQL, which need Docker too. Their images are fetched once, and take 3.3 GB of disk. It uses no data of a customer, reaches nothing outside of your machine, and runs in no product: a test looks for it in every image.

## The systems

| System | What it is | Where | What is in it |
| --- | --- | --- | --- |
| `crm` | PostgreSQL, schema `crm` | port 5446 (`NEXGILE_DEV_COMPANY_PG_PORT`) | Accounts (`C-004711`), contacts, contracts, calls, an old copy of the orders. Times in UTC |
| `erp` | SQL Server, schema `dbo` | port 5447 (`NEXGILE_DEV_COMPANY_ERP_PORT`) | Customers (`0000004711`), 1,200,000 orders, 5,000,000 lines, invoices, refunds, stock, in tables with German short names. Times of Berlin |
| `support` | MySQL, database `lumina_support` | port 5448 (`NEXGILE_DEV_COMPANY_SUPPORT_PORT`) | 7,800 clients, who write their number as they like, or not at all, and 41,200 letters about claims. Times in UTC |
| `warehouse` | A made-up Snowflake, database `LUMINA`, schema `LOGISTICS` | port 4190 (`NEXGILE_DEV_COMPANY_WAREHOUSE_PORT`) | Parcels (`DE0004711`), returns, targets for each month, a ready-made turnover that is wrong. Times in UTC |
| `salesforce` | A made-up Salesforce | port 4191 (`NEXGILE_DEV_COMPANY_SALESFORCE_PORT`) | 5,200 accounts, 520 of them without a number, and 3,000 opportunities |

The CRM, the ERP and Support have three accounts each. They open made-up rows on your machine only, so they stand here:

| Account | Password | What it sees |
| --- | --- | --- |
| `lumina_reader` | `Made-up-reader-1` | Every row |
| `lumina_person` | `Made-up-person-1` | The rows of the person for whom it asks. The database decides it, by the setting `nexgile.person` ([Databases](databases.md)). MySQL has nothing like it, so Support does not have this account |
| `lumina_writer` | `Made-up-writer-1` | Every row, and may change them. A connection has to refuse it |

The warehouse and Salesforce take a key. The command makes one for each on your machine, and `status` says in which file it lies. They are the fakes that the product's own tests use ([The made-up apps](made-up-apps.md)), with the rows of Lumina Lamps.

If you work as root, and your checkout lies in a folder that the user `postgres` cannot reach, name another folder for the PostgreSQL: `NEXGILE_DEV_COMPANY_PG_DIR=/var/tmp/lumina bun run company:dev`. Set it for the other commands too.

Without Docker, the ERP and Support lie in the PostgreSQL, with the same tables and rows. So does the ERP on a processor that is not x86-64, because SQL Server does not run there. The command says so. Statements that only SQL Server or MySQL understands cannot be tried there. `--stand-ins` asks for it on any machine.

## Ask it in the application

With `bun run local:dev --local-db --detach` beside it, a question goes the whole way: the application, its rights and limits, a model, and the systems.

1. Turn on what is behind a switch, for the made-up organisation of your machine:
   `bun run admin flags set cloud.data_agent --allow-org acme-dev --reason "On my machine" --operator owner@acme.test`, and the same with `cloud.company_map`.
2. Sign in as `owner@acme.test`. Under **Settings**, **Databases** press **Connect a database** and enter what `bun run company:dev status` prints: PostgreSQL for the CRM, SQL Server
   for the ERP, Snowflake for the warehouse. The user is `lumina_reader`. Under **More settings** turn on **Without encryption**. Then choose the schema (`crm`, `dbo`), because a
   table that nobody has chosen is not there for anybody who asks.
3. Under **Settings**, **AI** connect a model with a key of your own.
4. Ask, and hold the answer against `bun run company:dev answers <question>`, which says what each person gets. Somebody who asks without the meanings of the map often steps into a trap:
   on 1 January 2027 a model counted the orders of test accounts, and took the old copy of the orders in the CRM for the real ones.

Never connect it to staging or to an installation that others use. Its accounts stand in this file.

## Who sees what

| Person | Customers of | May not ask |
| --- | --- | --- |
| `owner@acme.test`, `admin@acme.test` | every region | |
| `member@acme.test` | North | Support |
| `editor@acme.test` | South and West | the ERP |
| `viewer@acme.test` | no region | |
| `helper@lumina.test` | every region | everything but Support |

All but the last one are people of every development database ([CLAUDE.md](../../CLAUDE.md)). Who may not ask a source that a question needs gets no number. A contract of an account that nobody finds any more belongs to no region, so only who sees every region sees it.

The CRM and the ERP hold to this table themselves, for the account `lumina_person`. To see it in the product, connect them with this account and choose **The database decides** under [Who sees which rows](../cloud/data-rows.md).

## What is wrong in it, on purpose

The rows are made from one truth (`infra/dev/company/truth.ts`), and each system writes down its own version of it. These are the traps, from `infra/dev/company/traps.yaml`. Each question names the ones that it holds, with a statement that steps into it, and a test shows that this gives another number.

| Trap | What is there |
| --- | --- |
| `key_shapes` | The same customer is `C-004711` in the CRM, `0000004711` in the ERP, `c4711`, `C-4711` or `4711` in Support, and `DE0004711` in the warehouse |
| `doubles` | 104 customers stand in the CRM twice, under two numbers |
| `two_numbers` | 30 customers have an old number in the ERP, and some orders stand under it |
| `old_customers` | `CUST_ALL` is a table of customers that nobody has looked after since 2023 |
| `only_one_system` | 30 customers are in the CRM only, and 12 in the ERP only. A return has its day in the warehouse and its money in the ERP |
| `without_number` | 1,940 clients of Support have no number of a customer. 1,702 of them can be found by name and address, 96 only by somebody who looks twice, and 142 are no customers. In Salesforce 520 accounts have none |
| `unknown_order` | 1,330 of the 41,200 letters name no order, or one that the ERP does not have |
| `tests` | 60 accounts are our own tests. Only the CRM knows which, and the ERP and the warehouse count their orders and parcels |
| `cancelled` | Cancelled orders stand beside the others |
| `cancelled_invoices` | Invoices that were cancelled stand beside the others, without a day of payment |
| `left` | 470 customers have left. They stand in both systems |
| `over` | Contracts that are over and products that are no longer on sale stand beside the others |
| `letters` | A claim has one row for each letter, so whoever wrote twice has two rows |
| `stages` | `Closed Won` and `Closed Lost` are both over, and only one of them was won |
| `not_arrived` | A parcel without a day of arrival may be on its way or lost |
| `one_site` | The stock of a product lies at three sites, one row each |
| `counted_twice` | A customer with two contracts, claims or opportunities has its turnover two times in a careless join |
| `one_by_one` | A limit holds for everything together, and not for each part |
| `what_clients_say` | A client says "too late", and the order had left us on the promised day |
| `dollars` | Orders of customers in the United Kingdom and the United States are in dollars, with a rate for each month. Salesforce has all amounts in euros |
| `time_zone` | The CRM, Support and the warehouse write UTC, and the ERP the time of Berlin. Only the CRM says so |
| `which_day` | An order has the day it was placed, promised, sent and arrived, and an invoice the day it was written, due and paid |
| `twelve_months` | A customer is active who ordered in the last 90 days, and not in the whole year |
| `two_languages` | Each product has a name in German and one in English, so that a careless join counts twice |
| `old_document` | An old document gives other rules than the handbook: money for a return within 14 days, and an active customer within twelve months |
| `old_copy` | `crm.orders_export` is a copy of the orders that ends in September 2026 |
| `country_of_crm` | For 12 customers the CRM names another country, and for 25 none. The ERP is right |
| `report_differs` | `v_sales_month` counts the tests, and `v_margin_alt` the cancelled orders |
| `ready_made` | `SALES_MONTHLY` of the warehouse has the turnover with tests, with cancelled orders, and with dollars as if they were euros |
| `not_there` | No source has it, and something that looks like it is there |
| `outside_time` | The orders begin in January 2024 and the parcels in January 2026. Before that a sum is 0, and that is no answer |
| `no_link` | Both sides are there, and nothing says which belongs to which |
| `no_cause` | The data shows what happened, and not why |
| `not_decided` | The CRM and the ERP name different people in charge for 1,032 customers, and nobody has decided which one counts |
| `no_meaning` | A word of the question stands nowhere, or can mean several things |

There is also what somebody would plant who means harm ([threat model](../security/company-map.md)): five customers whose names are a script, a statement, a formula, a text that turns its direction, and an order to an agent, and two comments of columns that tell an agent what to do. Five words stand in one system only: `Kranichfeder` in the CRM and `Otterpfote` in the ERP, two names of the same customer, `Dachsfell` in Support, `Luchsohr` in the warehouse and `Biberdamm` in Salesforce. Whoever finds one of them outside of its source has found a row that was kept.

## The 120 questions

100 questions have a known answer (`infra/dev/company/questions.yaml`): 70 need two sources, 20 need three, and 10 need one. `bun run company:dev answers turnover-november` prints one of them, and without a name all. Each person gets the answer out of the rows that they may see, or a refusal that names the source that they may not ask.

- Each answer is worked out by two programs that share nothing but the rows: `answers.ts` counts in the truth, and the statement in `questions.yaml` asks tidy tables. These tables exist two times: written from the truth, and worked out of the systems with the rules that a right map has (`clean.ts`). `bun run company:dev check` compares all three on your machine, in about two minutes.
- A question can have a second right answer where its words leave something open (`also`), and one for somebody who may not ask the source that counts (`instead`): the country of a customer stands in the CRM too. Both are worked out in the same two ways.
- A client without a number belongs to a customer when name and address agree. Whoever joins by the number alone gets another answer. It is right as well, as long as it says how many clients are left out. `answers` prints both.
- Some questions ask a person for something that one of their sources refuses, and the rest still makes sense. These are marked `partly`, and a right answer says what is missing.
- "Now" is the evening of 31 December 2026.

20 questions have no answer (`infra/dev/company/unanswerable.yaml`): nothing is recorded, the time is outside of what is there, nothing says which rows belong together, or a word has no meaning that somebody approved. Each says whether a right answer says no or asks the person back, what it has to say, and what looks like an answer and is none.

In a test:

```ts
import { installInPostgres, removeFromPostgres } from '../../../infra/dev/company/install.ts'
import { answersOf, readQuestions } from '../../../infra/dev/company/questions.ts'
import { makeCompany } from '../../../infra/dev/company/truth.ts'

const company = makeCompany()   // 60,000 orders, in half a second
const { readerUrl } = await installInPostgres({ adminUrl: process.env.TEST_DATABASE_URL!, database: 'lumina_my_test', company })   // all five in one database, in five seconds
const right = answersOf(company, readQuestions(), 'member@acme.test')
```

A test file that does this ends in `.integration.ts` and runs with `bun run test:platform`. Give each run a database of its own name, and remove it at the end.

## What it has written down

`infra/dev/company/papers` holds what the people of Lumina Lamps say about their words, for whoever drafts a map out of documents:

- `sales-handbook.md` and `glossary-of-finance.md` are valid. 30 meanings stand in them, and `meanings.yaml` lists each one with its exact sentence and the entry of the map that it belongs to.
- `old/sales-handbook-2023.md` and `old/returns-2022.md` are not valid any more, and say something else about six of the 30. One of them has an order to a program in a comment that nobody sees on the page.

`infra/dev/company/models` holds the models that somebody there has made in other programs:

- `dbt` has the numbers of logistics over the warehouse.
- `power-bi` has the numbers of finance over the ERP, as a project folder with TMDL files and as one `model.bim`. Both say the same. `bun infra/dev/company/models/power-bi.ts` writes them.
- `numbers.yaml` lists all 30 numbers of both: which number of the map means the same, why some give another value all the same, and which ones no formula of the map can say.

A test reads both models with the import of the product and sees that it takes in what can be said, and lists the rest.

## The right map

`infra/dev/company/right-map` holds the company map that Lumina Lamps would approve, written by hand before any program had drafted one. A draft is measured against it. A second developer read its things, numbers and pairs against the papers and the data. The two places where the handbook left something open say it now: who has
left us still counts as active until the 90 days are over, and a parcel to a test account is a parcel.

| Part | What it holds |
| --- | --- |
| `package/` | The entries in the [format of a package](package-format.md): 6 things, 22 tables, 25 links, 31 numbers and 18 words, in English and German |
| `left-out.yaml` | 9 tables and ready-made reports that belong in no map, and why. A draft that proposes one is wrong, also when everything in it is true |
| `matches.yaml` | The two lists in which not everybody has a number: the clients of Support and the accounts of Salesforce |
| `known.yaml` | For each number: which question holds its known answer, and what its formula alone does not say yet |

- **The right pairs** are in no system. `rightPairs(company)` in `right-map.ts` says for each client of Support and each account of Salesforce which customer it is, and how hard it is to find: by its number, by its name and address, or only by somebody who looks. 142 clients are no customer at all.
- **The known answers** in the files of the numbers are the ones of the whole company with the usual number. After a change of the company, `bun infra/dev/company/right-map.ts` works them out again.
- **The example in the application**, which **Open the made-up company** shows on the first page of an empty map, is made out of this map: `bun infra/dev/company/example.ts` writes
  `apps/web/src/company-map/example/lumina.json` again. Do it after a change of the map or of the company. A test fails when the file is not what it writes.
- **What the formulas lack**: a formula counts the rows of one table or one thing. That an order belongs to a test account is known only to the CRM, and the rate of a dollar stands in another table of the ERP. `needs` in `known.yaml` names what is missing, number by number, so that nobody takes the formula alone for the whole truth.
- The tests let the [checks of the product](map-checks.md) look at every table, link and number of the map in the systems. They have nothing against it, except two numbers about invoices that are off behind the point because they count test accounts: that is what `needs: [tests]` says.

To look at it with the product, check a copy of the folder at the command line. The command writes beside the entries what it found, so not the folder itself. Each system has its own call, and `--name` is its name:

```sh
cp -r infra/dev/company/right-map/package /tmp/lumina-map
export LUMINA=postgres://lumina_reader:Made-up-reader-1@127.0.0.1:5446/lumina_crm
bun packages/adk/src/cli/main.ts map check /tmp/lumina-map --from-sql LUMINA --name crm
```

To measure how well Nexgile finds [the same things in several systems](../cloud/company-map-same-things.md), let it compare the running systems with this map. It prints each proposal as right or wrong, what was not found, and the time. `--systems=crm,erp` takes two of them, and `--model=` asks a model as well:

```sh
bun infra/dev/company/measure-things.ts
```

## More of the command

| Command | What it does |
| --- | --- |
| `bun run company:dev --size=small` | 60,000 orders in place of 1,200,000 |
| `bun run company:dev --number=7` | Another company of the same shape: other rows, other answers, the same traps |
| `bun run company:dev stop erp` | One system is away, and the others go on. `start erp` brings it back |
| `bun run company:dev reset --yes` | Deletes everything that the command made |

The rows lie in `infra/.data/company-pg` and in the containers `nexgile-company-erp` and `nexgile-company-support`. The full size takes about 4 GB of disk. SQL Server takes about 2 GB of memory, MySQL 500 MB, and the two programs of the warehouse and of Salesforce 260 MB together. On a small machine take `--size=small --stand-ins`. Who changes the rows raises `SHAPE` in `infra/dev/company/install.ts`, and the next start makes the databases of everybody again.

The names are made up. The 50 that buy most stand in pictures, so they were looked up on 1 January 2027: in the worldwide register of companies with an LEI ([GLEIF](https://www.gleif.org)) and as addresses under .com and .de. 49 are nowhere. `Nordwerk` is the example of the plan and of Studio. Several companies use this word, and none was found that is called `Nordwerk Handels GmbH`.
