# The agent stack on your machine

`bun run agents:dev` starts everything that an agent needs on one machine: the Runtime with a database of its own, made-up business systems that an agent can read and change, a made-up database of a company, a scripted model, a sign-in page with test people, and the console. It needs Bun and an installed PostgreSQL 16 or later. It needs no Docker, no shared database, no customer's system, no paid model and no internet.

```sh
bun install
bun run agents:dev --detach     # starts everything and returns when it answers (a few seconds)
bun run agents:dev status       # what answers now; ends with 1 when a part is down
bun run agents:dev stop         # stops what the start left running, and nothing else
bun run agents:dev reset --yes  # stops it, and deletes its database, its key and its logs
```

With `--telemetry` the Runtime also sends its traces, numbers and log to a Grafana on this machine ([telemetry.md](telemetry.md#charts-and-alerts)). With `--features=files,sealed_box` these [new parts](runtime.md#new-parts-of-an-area) are on in the area `finance`. With `--features=knowledge` its agents [search by meaning](search.md) with the small model that `bun run models:fetch` brings once (about 350 MB). With `--boxes` programs of steps and agents run in [sealed boxes](sealed-box.md) there: this alone needs Docker, and its image, which you build once with `docker build -f infra/agent-runtime/box/Dockerfile -t nexgile/agent-box:dev .`. With `web` among the features as well, and gVisor in Docker (`sudo sh infra/agent-runtime/box/install-gvisor.sh`), agents open pages in a [browser](web.md#a-page-in-a-browser), whose image you build in the same way: `docker build -f infra/agent-runtime/browser/Dockerfile -t nexgile/agent-browser:dev .`. Without `--detach` the command stays in the foreground until Ctrl+C. A second start says that it runs already and starts nothing.

| Part | Address | What it is |
| --- | --- | --- |
| Runtime | http://127.0.0.1:4150 | `apps/agent-runtime`, the real program ([runtime.md](runtime.md)). `/health/ready` says whether it works, `/api/v1` is its API |
| Made-up business systems | http://127.0.0.1:4151 | `infra/dev/fake-business.ts`. `/_dev` says what is there. https://localhost:4157 is the same over TLS, for whoever shows [a client certificate](#yardly-the-system-of-a-freight-company) |
| Scripted model | http://127.0.0.1:4152/v1 | `infra/dev/fake-llm.ts`: speaks like the API of OpenAI, takes no key, plays the agents of four examples, and answers what a test tells it |
| Sign-in | http://127.0.0.1:4153 | The development sign-in of the cloud stack (`apps/platform-api/scripts/dev-oidc.ts`): a page that lists the test people, without a password |
| Made-up outside services | http://127.0.0.1:4154 | `infra/dev/fake-apps.ts`: chat platforms, sign-ins for apps, mail, calendars, files and an agent of another company, all made up ([made-up-apps.md](made-up-apps.md)). `/_dev` is a page |
| Made-up MCP servers | http://127.0.0.1:4156/servers | `infra/dev/fake-oauth-mcp.ts`: servers with tools, texts and prompts, one for each way to sign in. The address lists them, with what to enter. With `--features=mcp,settings` an administrator of `finance` adds them on the page **Connections** ([mcp.md](mcp.md#add-a-server-on-the-page)) |
| Made-up web, with `--features=web` | http://127.0.0.1:4158/_dev | `infra/dev/fake-web.ts`: four searches, and sites whose names end in `.example.test`, for which it is the proxy ([below](#the-made-up-web)) |
| Made-up warehouses, with `--features=connections` | http://127.0.0.1:4160/_dev | `infra/dev/fake-warehouses.ts`: a Snowflake, a Databricks, a BigQuery and a Redshift on the five ports after it, and a DynamoDB on 4171, each with the same small shop. The page says what to type into the form of a database ([databases.md](databases.md)). With `--features=connections,settings` an administrator of `finance` connects them |
| Made-up website, with `--features=knowledge` | http://127.0.0.1:4166 | `infra/dev/fake-website.ts`: a help site with guides, circles, odd addresses and a part behind a sign-in, which a knowledge base reads ([websites as a source](knowledge-bases.md#websites-as-a-source)). Below `/app/`, `/parts/0`, `/shop` and `/odd/…` stand pages that show their text only after their scripts have run (`infra/dev/fake-drawn-site.ts`): with `--boxes`, gVisor and the image `nexgile/agent-browser:dev` a source opens them in a browser. http://127.0.0.1:4166/_dev lists what to change on it, or how to switch it off |
| Made-up document systems, with `--features=knowledge` | http://127.0.0.1:4172/_dev | `infra/dev/fake-document-company.ts`: a SharePoint, a Google Drive, a Confluence and a Notion with the documents of an IT service, which a knowledge base reads ([document-systems.md](document-systems.md)). The area `finance` has a connection to each, and the test people have an account there ([below](#the-made-up-document-systems)) |
| Made-up Git server, with `--boxes --features=web,workbench,connections` | http://127.0.0.1:4174/acme/shop | `infra/dev/fake-git-host.ts`: a server that answers as GitHub does, with the repositories of a shop, an issue and checks, for agents that work in repositories ([below](#an-agent-that-repairs-a-mistake-in-a-repository)) |
| Made-up makers of models, with `--features=models` | http://127.0.0.1:4175/_dev | `infra/dev/fake-model-makers.ts`: strict copies of the eleven makers of **Add a provider** ([models.md](models.md#makers-that-are-ready-to-choose)), each reached under its real name, so that nothing but a key is missing on the page and no key goes to a real one. The page says the key and the models of each, and which commands plan what goes wrong, take a list away or make it long |
| Made-up memory services, with `--features=memory` | http://127.0.0.1:4173/_dev | `infra/dev/fake-memories.ts`: a Bedrock AgentCore, an Azure AI Foundry, a Vertex AI Memory Bank with its Sessions, a Mem0, and a Supermemory, where an area can keep what its agents remember ([memory.md](memory.md#a-memory-service-of-another-company)). The page says what to type into **Where memories lie**. With `--features=memory,settings` an administrator of `finance` connects them ([below](#the-made-up-memory-services)) |
| Made-up page readers, with `--features=files` | http://127.0.0.1:4176/_dev | `infra/dev/fake-page-readers.ts`: an Azure AI Document Intelligence, a Google Document AI and an Amazon Textract, which read what stands on scans and photos ([files.md](files.md#a-service-that-reads-pages)). The page says what to type into **Scans and photos**. With `--features=files,settings` an administrator of `finance` connects them ([below](#the-made-up-page-readers)) |
| Made-up indexes, with `--features=knowledge` and `outside_index` or `knowledge_facts` | http://127.0.0.1:4180/_dev | `infra/dev/fake-indexes.ts`: a Qdrant, an Azure AI Search, an OpenSearch, a Vertex AI Search, a RAG Engine, a Neo4j, a SingleStore and an ArangoDB on the eight ports after it, each with the handbook of a help desk that a company has cut into parts already. The page says what to type into **Where the index of a knowledge base lies** ([company-index.md](company-index.md#connect-one-on-a-page)). With `--features=knowledge,outside_index,settings` an administrator of `finance` connects them. The Neo4j also has two machines, two halls and a person of a plant, for [the facts of a knowledge base](knowledge-facts.md#in-a-neo4j-of-your-own) |
| Console | http://127.0.0.1:5182 | `apps/agent-console` in Vite's development mode: sign in here ([console.md](console.md)). It passes `/api`, `/sign-in` and `/sign-out` on to the Runtime, and `/talk/…` too: the page and the window for [people without an account](public-agents.md) are built files, so `bun run build` in `apps/agent-console` makes them, once and after each change of them |
| Sealed boxes | http://127.0.0.1:4155 | With `--boxes` only: `apps/agent-runtime/src/main.ts boxes serve`, which has Docker make a box for each program. An administrator of the area allows code on the page **Sealed box** |
| PostgreSQL | 127.0.0.1:5443 | A cluster of its own in `infra/.data/agents-pg`, with the Runtime's database `agent_runtime` and the made-up database `stockly` ([below](#stockly-a-made-up-database)) |

Everything listens on `127.0.0.1` only and holds made-up data only.

## What it never touches

- **No shared environment.** The command never reads `infra/dev/staging-db.env`. Of `infra/.env.local` it reads the ports below and nothing else. A part that it starts gets no address of a database and no setting of platform-api from your shell, so a shell that was prepared for staging or for `bun run local:dev` sends nothing there.
- **No database on another machine.** You may give the Runtime a database of your own in `AGENTS_DATABASE_URL` (the program's login) and `AGENTS_DATABASE_OWNER_URL` (the owner's login). Both must be on `127.0.0.1`, `localhost` or `[::1]`. Any other host is refused, and so is an address with a parameter that can name another server (`host`, `hostaddr`, `port`, `service`, `servicefile`). The message names the host and never the rest of the value.
- **No run outside development.** With `NEXGILE_ENV=staging` or `NEXGILE_ENV=production` the command, the made-up systems and the made-up outside services refuse to start.

## The Runtime

At each start the command writes the Runtime's settings to `infra/.data/agents-runtime.yaml` and starts `apps/agent-runtime/src/main.ts run --settings` with it. To change a setting, change `runtimeSettings` in `scripts/agents-dev.ts`.

- **The scripted model is the model of both areas**, for the roles `main` and `reserve` that the example package names in its `models.yaml` ([models.md](models.md)), and for the role `judge`, which some tests ask ([judges.md](judges.md)): there it tells German from English, finds a few words and says yes to every other question. It takes no key and has the price 0. It plays the agents of the examples `packages/adk/examples/returned-goods`, `packages/agent-runtime/examples/refund` and `packages/agent-runtime/examples/helpdesk` with a few rules (`infra/dev/made-up-agents.ts`), so that these examples run from the letter to the refund, plays the buyer of `packages/agent-spec/fixtures/v1/supplier-portal` ([below](#an-agent-on-a-computer-of-its-own)) and the reader of bills of `packages/agent-spec/fixtures/v1/bills`, who writes down a wrong total as it stands, so that a [judge that is a program](judges.md#a-program-of-your-own) finds it (`infra/dev/made-up-bill-reader.ts`), passes the [test of a model](models.md) on the page Models, answers simple [questions about runs](run-questions.md) in English and German with `--features=runs,run_questions` (`infra/dev/asked-about-runs.ts`), and answers every other question with one fixed sentence. A test that needs a model that calls tools brings its own script (`infra/dev/fake-llm.ts --scripted <file>`). The Runtime's own check asks all three. The settings read three values from the environment, which the command gives to the Runtime; for this check any value does, because it opens no database:

  ```sh
  AGENTS_DATABASE_URL=postgres://nexgile@127.0.0.1:5443/agent_runtime AGENTS_DATABASE_OWNER_URL=postgres://nexgile@127.0.0.1:5443/agent_runtime AGENTS_CLIENT_SECRET=made-up \
    bun apps/agent-runtime/src/main.ts try-models --settings infra/.data/agents-runtime.yaml
  # ok     scripted on "scripted" (finance.main, support.main): answers and calls tools. …
  ```

- **Calls to this machine never go to a proxy.** The settings name `127.0.0.1` and `localhost` under `network.noProxy`, so the Runtime reaches the scripted model and the made-up systems also from a shell that sends everything else to a proxy.
- **The area `finance` reaches the made-up systems**: Ledgerly through the connection `ledgerly` ([http.md](http.md)), and Stockly with the login that only reads through `stockly` ([databases.md](databases.md)). The connection `return-desk-code` waits for the [worker](workers.md) of the example `returned-goods`, which you start yourself. The command gives their made-up secrets to the Runtime in its environment. `finance` is an area [for tests](identities.md#where-nothing-is-real), so an agent there needs no identity to use them. The area `support` reaches neither.
- **Two logins**, as [database.md](database.md) asks: `nexgile` owns the database and brings its tables up to date at each start, and `agent_runtime_program` is the Runtime's own login, which may not change a table. The cluster asks nobody for a password, and takes connections from this machine only.
- **The key** that encrypts what the Runtime keeps hidden is made on your machine at the first start, in `infra/.data/agents-runtime.key`. It is in no repository. `reset --yes` deletes it together with the database that it belongs to.
- **Emails** of the inbox become files in `infra/.data/agents-mail`. Large values lie in `infra/.data/agents-objects`.
- **Releases.** The key that signs them for this Runtime is made at the first start too: `infra/.data/agents-releases.pem`. Sign a package with it, and put the file into the folder of an area:

  ```sh
  nexgile-agents sign my-agent --released-by person:mia@acme.test --key-file infra/.data/agents-releases.pem \
    --out infra/.data/agents-releases/finance/my-agent.tar.gz
  ```

  It is installed within ten seconds. An operator [activates it](releases.md). Both areas take a release without a test report too, because they are areas for tests (`forTests`).
- **Two areas**, with the test people of `infra/dev/seed/users.json`, so that the wall between areas can be tried:

| Area | administrator | operator | builder | approver | auditor | Other roles |
| --- | --- | --- | --- | --- | --- | --- |
| `finance` | `owner@acme.test`, `admin@acme.test` | `admin@acme.test`, `owner@acme.test` | `editor@acme.test` | `owner@acme.test`, `admin@acme.test` | `viewer@acme.test` | `finance-lead`: `owner@acme.test`. `finance-head`: `admin@acme.test`. `shipping-lead`: `owner@acme.test`. `shipping-head`: `admin@acme.test`. `buyer`: `owner@acme.test`. `employee`: everybody except `admin@acme.test`. `member@acme.test` has only this one |
| `support` | `owner@globex.test` | `owner@globex.test` | `member@globex.test` | `owner@globex.test` | `viewer@globex.test` | none |

With `--studio`, Olivia Owner and Adam Admin administer `support` too: what the page **Studio** decides holds in every area, so only whoever administers all of them decides it.

To sign in, open the console at http://127.0.0.1:5182 and pick a person. The Runtime sends the browser to the sign-in page on port 4153 and takes the person back with the roles of the table. The console's address is the `address` of the Runtime's settings, so links in emails lead there, and a change that a page of another address sends is refused. A person of one area gets 404 for the other area. The settings name the client of the sign-in as that one prints it at its start, and its secret reaches the Runtime through the environment of its process, not through the file.

A program signs in there too, when it wants to [ask an agent](asked-by-others.md) (`--features=a2a`). `made-up-platform` is its name, and `dev-only` its password. With `person` it gets a token in the name of one of the test people, who has to have signed in to the console once:

```sh
curl http://127.0.0.1:4153/token -d grant_type=client_credentials -d scope=agents.ask \
  -d client_id=made-up-platform -d client_secret=dev-only --data-urlencode person=member@acme.test
```

## A help desk to talk with

`packages/agent-runtime/examples/helpdesk` is an agent with which people [talk](conversations.md). It works with Ledgerly below and with a page of rules in its own package, and the scripted model plays it in English and German.

```sh
bun run agents:dev --detach --features=chat
bun packages/adk/src/cli/main.ts sign packages/agent-runtime/examples/helpdesk --released-by person:mia@acme.test \
  --key-file infra/.data/agents-releases.pem --out infra/.data/agents-releases/finance/helpdesk.tar.gz
```

Ten seconds later it is installed. Sign in to the Console as Adam Admin and activate it under **Agents** of the area Finance. Then ask as Mia Member: "Is inv-1001 paid, and how long can the lamp go back?", "And the other one, inv-1002?", "Please pay inv-1001 back, it came broken".

## A chart beside the chat

`packages/agent-spec/fixtures/v1/turnover` is an agent that puts [charts, tables, documents and pages beside the chat](sheets.md). It reads the turnover of Ledgerly below, from January 2025 to December 2026, and the scripted model plays it in English and German.

```sh
bun run agents:dev --detach --features=chat,files
bun packages/adk/src/cli/main.ts sign packages/agent-spec/fixtures/v1/turnover --released-by person:mia@acme.test \
  --key-file infra/.data/agents-releases.pem --out infra/.data/agents-releases/finance/turnover.tar.gz
```

Activate it as the help desk above, and ask as Mia Member: "Make me a chart of the turnover by month.", "Make the bars blue and add January 2025", "Make the lamps orange", "Show only the bulbs", "Now as a line", "The turnover of 2025 and 2026 as a table", "Write a report about the turnover from January to March 2026", "Show me how you do it, as a flow". A pie of June 2026 is refused, because more bulbs came back than were sold.

## Pages and files for a shop

`packages/agent-spec/fixtures/v1/product-pages` writes [pages of HTML, files of JSON and XML](written-files.md). It needs no made-up system, and the scripted model plays its writer and its bookkeeper.

```sh
bun run agents:dev --detach --features=chat,files,memory
bun packages/adk/src/cli/main.ts sign packages/agent-spec/fixtures/v1/product-pages --released-by person:mia@acme.test \
  --key-file infra/.data/agents-releases.pem --out infra/.data/agents-releases/finance/product-pages.tar.gz
```

Activate it as the help desk above. As Eddie Editor, start **Page of a product** under **Starts** with a number, a name, a price, three pictures and some sizes. The run waits for the shop lead: as Olivia Owner, open the question in the **Inbox**, look at the page and give another price. Then the page is there in version 2, and **Compare with 1** shows what is different. After a yes, the same stands under **Files** of the run as JSON, with a line for each size and as a feed. For **Turnover of a month**, write under "What was sold" a line for each sale, as "S-0815 3 pieces 269.70 EUR". With a comma in a number, the bookkeeper's first file does not fit its shape: the run shows the draft with the place, and the file that was repaired after it.

## With Studio on the same machine

Everything from an empty organisation to an answer in Teams can be done on one machine: Studio is [`bun run local:dev --local-db`](../cloud/local-stack.md#without-docker), and the Runtime this command.

```sh
bun run local:dev --local-db --detach
bun run agents:dev --studio --features=chat,channels,knowledge,files,connections,settings --detach
```

1. In Studio (http://localhost:5180), sign in as Olivia Owner, open **Studio**, **Runtimes** and press **Connect a Runtime**. It shows a code.
2. In the Console (http://127.0.0.1:5182), sign in as the same person and enter the code on [the page **Studio**](connect-studio.md#the-page-studio). `bun run agents:dev pair <code>` does the same without a page, as `studio pair` does [on a server](connect-studio.md#pair-a-runtime). A few seconds later the page in Studio says that it is connected.
3. Drafts are tried and tested in the area **Finance**, which is for tests, as **Support** is. A release for tests goes there with one press.
4. With `--studio` there is a third area, **IT service**, for the real work, with the same people: it takes only a release that was tested, that a second person has approved and that is signed with a key that counts here: on the page **Studio**, one administrator asks for the key with which the organisation signs, and the other one agrees (Olivia Owner and Adam Admin). Its chat programs are connected on the page **Channels**.
5. With `channels` and `knowledge` both on, such a bot reaches the made-up Teams, Slack and Telegram under their real names, as the [document systems](#the-made-up-document-systems) are reached. What the page **Channels** asks for (App ID, tenant, secret, tokens) stands at http://127.0.0.1:4154/_dev, under the sign-ins of each service. Then tell the made-up program where the bot is, as somebody does it on the pages of the real one, and write to it as in [the next section](#the-same-help-desk-in-teams-slack-and-telegram):

```sh
curl -X POST http://127.0.0.1:4154/_dev/teams/bot -H 'Content-Type: application/json' -d '{ "messaging_endpoint": "http://127.0.0.1:4150/api/v1/channels/teams/it-service" }'
```

   A made-up chat program knows one bot. So the one of the area Finance hears nothing there meanwhile, until the next start. To try a bot at the real Teams, Slack or Telegram from this machine, leave `knowledge` out: then a bot of the page **Channels** goes to the real ones.

The project **Help desk to talk with** of the [app store](app-store.md) is the shortest way through all of it. It works with the connection `desk`, the made-up service desk, and with the knowledge base `help-desk`, which somebody makes in
the Console: the made-up SharePoint has a folder with guides (**IT Service**, Documents, Guides), and the made-up website more of them. The scripted model plays its agent in English and German.

## The same help desk in Teams, Slack and Telegram

With `--features=chat,channels` the area Finance has a bot in each of the three [chat programs](channels.md) of the [made-up outside services](made-up-apps.md), with the help desk above. It answers cards with approvals and questions in Teams and Slack. No account of any of them is needed. What a person does there is one call:

```sh
bun run agents:dev --detach --features=chat,channels
curl -X POST http://127.0.0.1:4154/_dev/slack/say -H 'Content-Type: application/json' -d '{ "person": "mia", "text": "Is inv-1001 paid?" }'
curl http://127.0.0.1:4154/_dev/state?service=slack   # everything that stands there now
```

1. The bot does not know Mia yet. The button **Sign in** of its answer has a link: open it where Mia Member is signed in to the Console, press **Yes, link both**, and say the number that the page shows to the bot in the same way. Then the first question is answered.
2. Teams is the same with `/_dev/teams/say`.
3. Telegram gets nothing before an administrator has said yes to that: sign in as Olivia Owner, open **Channels** and then **Telegram**, and allow it. A person begins there with `/_dev/telegram/start`.

A new start of the command empties the made-up chat programs. Who is linked with whom stays in the Runtime's database.

## An agent that asks the agent of another company

`packages/agent-spec/fixtures/v1/parcels` asks the made-up freight agent where a parcel is, and has a delivery moved to another day after a person has said yes ([other-agents.md](other-agents.md)). The scripted model plays it.

```sh
bun run agents:dev --detach --features=a2a,connections,settings,files
bun packages/adk/src/cli/main.ts sign packages/agent-spec/fixtures/v1/parcels --released-by person:mia@acme.test \
  --key-file infra/.data/agents-releases.pem --out infra/.data/agents-releases/finance/parcels.tar.gz
```

1. Sign in to the Console as Adam Admin, open **Connections**, then **Agents of other platforms**, and press **Add an agent**. Its address is `http://127.0.0.1:4154/freight.partner.test`.
2. Turn on **Find a shipment** and choose **Only reads** beside it: a skill counts as one that changes something until you say otherwise. Turn on **Change a delivery day** too. The client ID is `nexgile-runtime`; `http://127.0.0.1:4154/_dev` names the made-up secret. Call the connection `freight`, because the package calls it so.
3. Activate the release under **Releases**, and start a run under **Starts**: "Where is my parcel?" with the number 88213. The freight agent asks for the number, ours gives it, and the answer comes with the delivery note.
4. "Please deliver it on 2027-01-15." waits for Olivia Owner in the inbox.

What the freight agent does next, such as needing days or asking for a password, is told to it with [its commands](made-up-apps.md#a2a-the-agent-of-another-company-and-an-assistant-that-asks-ours).

## The made-up business systems

One program on port 4151 plays the systems of a company. Nothing in it is a real company, person or account. It keeps everything in memory: a new start, or `POST /_dev/reset`, brings back what it starts with.

### Ledgerly, a made-up finance system

A REST API at `http://127.0.0.1:4151/ledgerly` with customers, invoices, refunds and supplier records, and with a report of the turnover by month and product (`GET /ledgerly/turnover?from=2026-01&to=2026-12`). Its description in OpenAPI 3.1 is at `/ledgerly/openapi.json`, and `GET /_dev` lists its made-up sign-ins: two API keys (one may only read), a name with a password, and an OAuth client whose tokens last 300 seconds.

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

### Servicely, a made-up service desk

The connector for [ServiceNow](servicenow.md) is tested with it. It is a REST API at `http://127.0.0.1:4151/servicely` in the shape of the Table API of ServiceNow, as its documentation describes it, so that a connector for a service desk can be built and tested without an instance. It is not a copy of that product: it has the few tables and rules that a test of an agent needs.

| Call | What it does |
| --- | --- |
| `GET /api/now/table/{table}` | A list, with `sysparm_query`, `sysparm_fields`, `sysparm_limit`, `sysparm_offset`, `sysparm_display_value`, `sysparm_exclude_reference_link`, `sysparm_no_count` and `sysparm_suppress_pagination_header` |
| `POST /api/now/table/{table}` | Makes a record: 201 with the header `Location` |
| `GET /api/now/table/{table}/{sys_id}` | One record |
| `PATCH /api/now/table/{table}/{sys_id}` | Changes the fields that the body names. `PUT` does the same |
| `DELETE /api/now/table/{table}/{sys_id}` | An administrator only: 204 |
| `GET /api/now/attachment` | The files of records, with `sysparm_query`, `sysparm_limit` and `sysparm_offset` |
| `GET /api/now/attachment/{sys_id}` | What is known of one file, and with `/file` behind it its bytes |
| `POST /api/now/attachment/file` | A new file: `table_name`, `table_sys_id` and `file_name` in the address, and the bytes as the body |
| `DELETE /api/now/attachment/{sys_id}` | Takes it away: 204 |
| `GET /oauth_auth.do` | The page on which a user agrees that a program works in their name (OAuth 2.0 with `response_type=code`, with or without PKCE). It lists the made-up users as links and asks for no password. A test takes the address with `&user=<user name>` and is sent back with a code, or with `&user=` and is sent back with `access_denied`. `redirect_uri` has to be an address of this machine |
| `POST /oauth_token.do` | A token for a user, for 1800 seconds: a form with `grant_type=authorization_code` (a code holds once and for 60 seconds), `grant_type=password` or `grant_type=refresh_token` |

`POST /_dev/accounts` with `{ "system": "servicely", "account": "mia.member" }` answers as `POST /oauth_token.do` does, without the page and without a password: a [test for a person](tests.md#for-a-person) asks there. A user that is not in the table below is refused with 400.

The tables are `incident` and `sc_request` (both extend `task`), `sysapproval_approver`, `kb_knowledge`, `sys_user` and `sys_user_group`, and six that can only be read: `sys_db_object` (the tables), `sys_dictionary` (the fields of each table), `sys_choice` (the texts of the choices), `sys_journal_field` (the comments and work notes), `sys_user_role` (the roles) and `sys_user_has_role` (who has which). The files beside a record are in `sys_attachment`, and are read and put there over `/api/now/attachment`. It starts with 12 incidents, 5 requests, 5 approvals, 5 knowledge articles, 8 users and 3 groups, with the same ids after each start. Three incidents name an invoice of Ledgerly in `u_invoice_no`.

A call signs in with a user name and a password (`Authorization: Basic`) or with a token. The users are made up, and so are their passwords, which `GET /_dev` lists. Five of them are the people of the area `finance`, to be found by their address:

| User | Roles | Address | Time zone |
| --- | --- | --- | --- |
| `adam.admin` | `admin` | `admin@acme.test` | Europe/Berlin |
| `olivia.owner` | `itil` | `owner@acme.test` | Europe/Berlin |
| `eddie.editor` | `itil` | `editor@acme.test` | America/Chicago |
| `victor.viewer` | `itil`, `snc_read_only` | `viewer@acme.test` | Europe/London |
| `mia.member` | none | `member@acme.test` | Europe/Berlin |
| `rita.requester` | none | `rita@servicely.test` | Asia/Kolkata |
| `svc.agents` | `itil` | `agents@servicely.test` | UTC |

Who may do what (`SERVICELY_RIGHTS` in `infra/dev/fake-business/servicely.ts`, which `GET /_dev` shows too):

- admin: reads and writes every record, and is the only one who deletes.
- itil (an agent of the desk): reads every incident, request, approval and knowledge article, with the field work_notes. Makes and changes incidents, requests and articles. An incident that is closed or cancelled is changed by an administrator only.
- snc_read_only: writes nothing, whatever other role the user has.
- A user without a role (a requester): reads the incidents they called or opened and the requests that are for them or that they opened, without the field work_notes. Makes an incident or a request, which is then their own. Changes of their own records only a few fields (short_description, description, urgency, category, u_invoice_no, comments; of a request short_description, special_instructions, comments). Reads knowledge articles that are published and have no role.
- An approval is changed by its approver alone (state and comments), and by an administrator.
- Every user reads the users and the groups. A user without a role sees only active users, and not the field mobile_phone.
- Every user reads sys_db_object, sys_dictionary and sys_choice. Nobody writes them.
- sys_user_has_role: every user reads their own roles, and an administrator those of everybody.
- sys_journal_field: admin and itil read every entry. Others read the comments of the records that they may read, never the work notes.

It is quiet where a connector expects an error. Each row is what the documentation of the real system says, or what such a desk does, and each has its test in `infra/dev/__tests__/servicely.test.ts`:

| What it does | What that means for a connector |
| --- | --- |
| The limit is applied before the rights. `sysparm_limit` is 10,000 when it is not given | A page can have fewer rows than the limit, or none, although later pages have rows for this user. Only a page without the link `rel="next"` is the last one |
| `X-Total-Count` counts what the query finds, before the rights | It is not the number of rows that the user will get |
| A part of `sysparm_query` that is not valid is ignored: a field that does not exist, or a journal field | The query finds more than was meant. `categori=billing^state=1` finds every new incident |
| To search a column is a right of its own beside the one to read it: `query_match` for exact values, `query_range` for everything else and for `ORDERBY`. Without it there is no error. In the made-up records every column is open, and a [world of its own](#a-world-for-each-test) closes one | A part of the query is ignored, or nothing comes back. An empty list does not say that there is no record |
| A `^` ends a value | A text from a person that goes into a query has to be checked first: `^ORstate=7` in it is a condition |
| A value that begins with `javascript:` is a program, and what it gives is the value. Servicely knows `javascript:gs.getUserID()` and `javascript:gs.getUserName()`, and lists every other one under `ignored` | A text from a person must not become one |
| Capital letters and accents count for nothing: `zurich` finds `Zürich` | Who compares what comes back in another way gets other records |
| A name in `sysparm_fields` that does not exist is ignored | The record comes without that field, with 200 |
| A list has no order of its own | Pages need `ORDERBY` in the query |
| There is no key against repeats, and the header `Idempotency-Key` means nothing | A `POST` that is sent twice makes two records. Write an id of the attempt into `correlation_id` and search for it before a second try |
| A write never fails because of one field: a field that does not exist, that the system fills or that the user may not write is left out | The answer is 200 or 201. Compare the record in the answer with what was sent |
| A rule changes a field back: `priority` follows from `impact` and `urgency`, `active` from `state` | The same |
| A text that is too long is cut (`short_description` after 160 characters) | The same |
| A rule can refuse the whole write: an incident in the state 6 or 7 needs `close_code` and `close_notes` | 403 with `Data Policy Exception`, and nothing is changed |
| Nothing compares versions | Of two changes of one record the later one wins. `sys_mod_count` and `sys_updated_on` say that somebody was there |
| A field that the user may not read is missing in the answer | Missing is not empty: a requester gets no key `work_notes` at all |
| A record that the user may not read answers 404, like one that does not exist | A 404 does not say that the record is not there |
| `comments` and `work_notes` take text and give back an empty text | The entries are in `sys_journal_field`, and in the display value of the field |
| Every value is a string, and a reference is `{ link, value }` (an empty one is `""`) | `"true"`, `"3"` and `"2026-12-01 01:15:00"` are texts |
| Times are stored in UTC. A display value is in the time zone of the user who asks | The same incident is opened on 1 December for one user and on 30 November for another |
| `sys_dictionary` lists the fields of `incident` under two names: its own under `incident`, the shared ones under `task` | Who reads only `name=incident` gets 6 of its fields. `sys_db_object.super_class` leads to the rest |
| An error has the shape `{ "error": { "message", "detail" }, "status": "failure" }` | Also 401, 403, 404 and the faults on request |

```sh
# SERVICELY_PASSWORD: the made-up password of svc.agents, as GET /_dev lists it
curl -u "svc.agents:$SERVICELY_PASSWORD" \
  'http://127.0.0.1:4151/servicely/api/now/table/incident?sysparm_query=category=billing^ORDERBYnumber&sysparm_fields=number,state,caller_id.email&sysparm_limit=5'
```

`GET /_dev/state` shows under `servicely` every record with its stored values, the entries of the journal, and under `ignored` the last 200 parts of queries, of field lists and of bodies that were left out without a word, each with its reason. A test reads there what its connector did not notice.

### Yardly, the system of a freight company

A system that is older than JSON, at `http://127.0.0.1:4151/yardly`. The example package [`freight`](../../packages/agent-spec/fixtures/v1/freight) works with it, and so do the tests of [XML and SOAP](xml.md). It has 24 made-up deliveries, `D-4701` to `D-4724`.

| Address | What it does |
| --- | --- |
| `POST /services/delivery` | SOAP 1.1: `GetDelivery`. A number that nobody knows comes back with the state `UNKNOWN`. The answer is in ISO-8859-1 |
| `POST /services/planning` | SOAP 1.2: `MoveDelivery` and `CancelMove`. The same `MessageID` gives the first answer again; with other words it is refused. Without one, each message moves the delivery |
| `GET /services/delivery?wsdl`, `GET /services/planning?wsdl` | The descriptions, without a sign-in |
| `GET /deliveries/{number}` | XML with two elements called `Id` in two namespaces |
| `PUT /deliveries/{number}/note` | Takes XML and answers in JSON. Knows `Idempotency-Key` |
| `GET /export/prices.csv?day=…` | A table with `;`, a comma in the amounts, and in Windows-1252 |
| `POST /export/stops` | A table with a tab between the values and without titles |
| `GET /notes/{number}.txt` | A text in Windows-1252 |

It refuses what the documents of SOAP refuse: another version of the envelope, another content type, a wrong `SOAPAction`, elements in another order or namespace, and a head that it has to understand and does not. Each refusal has its test in `infra/dev/__tests__/yardly.test.ts`.

Yardly takes every [sign-in](sign-ins.md) that a connection can have, at each of its addresses, and is as strict there:

| Sign-in | What it wants |
| --- | --- |
| `X-Api-Key`, or a name with a password | The word itself |
| A client certificate, over `https://localhost:4157/yardly` | One of its own authority. `GET /_dev/yardly/keys` gives it with its key, and its authority for the field `ca`. It is made anew at each start |
| A signed token (`Authorization: Bearer`) | RS256, PS256 or ES256 with a key it knows, `iss` `nexgile-agents`, `aud` `https://yardly.example`, at most 10 minutes from `iat` to `exp`, and a `jti` that it has not seen |
| An access token from `POST /oauth/token` | The client `nexgile-agents` proves who it is with a signed token (`private_key_jwt`) or with the certificate. A token that was given for the certificate is only good on a line that shows it. A signed token can be the grant too, for the account `dispatch@yardly.test` |
| The signature of AWS | The service `execute-api` in `eu-central-1`. `POST /sts` gives a role, for whoever knows its `ExternalId` |
| A signature over what is sent | `X-Yardly-Signature: sha256=…` over `{time}.{number}.{method}.{path}.{body}` with `X-Yardly-Time`, `X-Yardly-Number` and `X-Yardly-Key` |
| A name and password in the head of a SOAP message | WS-Security, as a digest or as the password itself, always with a nonce that it has not seen |

A clock may be wrong by a minute, no more. A number that was used before is refused, and so is one other letter in the body. `GET /_dev` lists the names and passwords.

### Filely, an archive of documents

It takes a file in every way that real systems have, and gives it back in every way, at `http://127.0.0.1:4151/filely`. The example package [`signed-contract`](../../packages/agent-spec/fixtures/v1/signed-contract) works with it, and so do the tests of [files over HTTP](http.md#files). It begins empty. `X-Api-Key: made-up-filely-key` reads and writes, and `made-up-filely-read-only-key` only reads.

| Address | What it does |
| --- | --- |
| `POST /files` | A form with parts: `folder`, `file`, and if you like `name`, `comment` and `about` (JSON) |
| `PUT /folders/{folder}/{name}` | The bytes of the file and nothing else |
| `POST /letters` | JSON, or a form of single values, with the file as Base64 in `content`. With `sha256` and `size` it checks what arrived |
| `GET /files?folder=&name=&sha256=` | What is there, with the digest and without the bytes |
| `GET /files/{id}`, `GET /files/{id}/content?version=` | One file, with its Base64 when `with=content` stands behind it; and its bytes |
| `GET /files/{id}/bundle` | An answer in XML with several parts (MTOM), as a SOAP system sends a file |
| `POST /signatures/check` | Takes the bytes of a file and says who has signed it: whoever stands behind `Signed by:` in it |
| `DELETE /files/{id}` | Takes it away |

It refuses what real systems refuse: a name with one of `" * : < > ? | \` (422), a file above its limit (413), an empty one, a body of another kind (415), and the same name in the same folder (409) unless `when_there` says `version` or `rename`. With an `Idempotency-Key`, the same request twice puts the file there once.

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

An order holds for the next `times` calls that match its `system`, `method` and `path`, a part of the path, or `pattern`, the whole path with `{name}` for any one part of it, such as `/invoices/{id}` (each may be left out). Orders are used in the order in which they were given. `GET /_dev/faults` shows the orders that wait, `DELETE /_dev/faults` takes them back, and `POST /_dev/settle` does the work of every late call now, so that no test has to wait five seconds. With `{ "within_ms": 60000 }` it does only what would come within a minute, and the rest comes a minute earlier.

### The true state

`GET /_dev/state` shows everything that is in the systems now, and what still waits. A test compares it with what an agent said: after `lost_answer` the agent got no answer, and the refund is in the state all the same. `GET /_dev/calls` lists the last 500 calls with the fault that each met.

### A world for each test

Tests that run side by side must not see each other. `POST /_dev/worlds` makes all systems once more, below an address of its own, with their own state, faults and calls:

```sh
curl -X POST http://127.0.0.1:4151/_dev/worlds -H 'Content-Type: application/json' \
  -d '{ "start": { "ledgerly": { "customers": [{ "id": "cus-1" }], "invoices": [{ "id": "inv-1", "customerId": "cus-1", "total": "120.00" }] } } }'
# { "id": "…", "url": "http://127.0.0.1:4151/_worlds/…", "urls": { "ledgerly": "http://127.0.0.1:4151/_worlds/…/ledgerly", "servicely": "http://127.0.0.1:4151/_worlds/…/servicely", "yardly": "http://127.0.0.1:4151/_worlds/…/yardly", "filely": "http://127.0.0.1:4151/_worlds/…/filely" } }
```

- A system that `start` does not name begins as always. In one that it names, a list that is left out is empty. A field that is left out gets a plain value (`EUR`, `paid`), and a row that the system could not hold is refused with a sentence.
- For Yardly, `start` names the `deliveries`: `{ "yardly": { "deliveries": [{ "number": "D-1", "day": "2027-03-01" }] } }`.
- For Filely, `start` names the `files`, each with `folder`, `name`, `type` and its `text` or `base64`, and `largest_file` in bytes.
- For Servicely, `start` names the records of `incident`, `sc_request`, `sysapproval_approver` and `kb_knowledge`. The users and the groups are always the made-up ones. A record names fields of its table with their stored values, as texts, and what it leaves out is what a new record has. A reference is a `sys_id`, or what a person would write: the `user_name` of a user, the `name` of a group, the `number` of an incident or a request of the same start. `comments` and `work_notes` take a text, which becomes one entry of the journal. An incident with a caller, and a request for somebody, is opened and made by that user when the start does not say by whom. A start is strict where a write is quiet: a field that the table does not have, a choice that is none, or a `priority` that does not follow from `impact` and `urgency` is refused with a sentence.

  ```json
  { "start": { "servicely": { "incident": [{ "short_description": "Refund for invoice inv-1 has not arrived", "caller_id": "rita.requester", "category": "billing", "u_invoice_no": "inv-1", "sys_created_on": "2026-12-17 09:30:00", "comments": "Where is my money?" }] } } }
  ```

  `closed_columns` beside the records closes a column to everybody but an administrator: `{ "table": "incident", "column": "u_invoice_no", "right": "query_match", "gives": "none" }`. With `none` nothing comes back, and with `all` that part of the query is ignored. A start that names only this keeps the made-up records.

  `own_tables` names tables that somebody has made in this instance, each with its fields and its records, beside the others: `{ "u_customer": { "label": "Customer", "extends": "task", "display": "u_name", "fields": { "u_name": { "type": "string", "label": "Name", "max": 80 }, "u_owner": { "type": "reference", "reference": "sys_user" }, "u_kind": { "choices": { "a": "Large" } }, "u_rate": { "type": "decimal", "attributes": "scale=9" } }, "records": [{ "u_name": "Lumina" }] } }`. A name begins with `u_` or `x_`, and the table has up to 20,000 records. Every user reads them. `times_in_queries` is `"user"` for an instance that reads a time in a query in the zone of the user who asks, or `"utc"`, which holds when a start does not say it.

- All commands of `/_dev` are there again below `url`, for this world alone: `<url>/_dev/faults`, `<url>/_dev/state`, `<url>/_dev/settle`, `<url>/_dev/accounts`.
- `DELETE /_dev/worlds/<id>` takes it away. There are at most 1,000.

### A server for files

`bun infra/dev/fake-sftp.ts` is a server for files over SFTP on port 4158, for the kind `sftp` of [a connection](file-places.md#sftp). `agents:dev` does not start it. It prints the fingerprint of its key, which is new at each start, and the name of its made-up account. The password stands in `DEV_SFTP` in that file. Its files lie in memory. It begins with one empty folder, `/home/desk`. With `--slowly 60`, somebody writes `/home/desk/arrivals/payments.csv` there for 60 seconds, again and again, so you can look how [a run waits for it](file-places.md#a-file-that-is-still-being-written).

## The made-up outside services

A second program, on port 4154, plays the services of other companies that an agent works with: people write to it in a chat, it answers there, sends mail, looks into a calendar. http://127.0.0.1:4154/_dev shows what arrived and lets you say something as a made-up person. Its faults, its worlds and what each service refuses are in [made-up outside services](made-up-apps.md).

## The made-up web

`bun run agents:dev --features=web` starts `infra/dev/fake-web.ts` on port 4158 and gives the area `finance` the connection `the-web` ([web.md](web.md)): a search, and the pages of a customs office and of a post. No page of the internet is asked. With `--boxes`, gVisor and the image `nexgile/agent-browser:dev`, a browser opens them too, and may fill in forms on `customs.example.test`: a tariff to look up at `/tariffs`, a question to send at `/ask`, a sign-in and a payment that it has to leave alone at `/account` and `/pay`.

- **The sites** are `customs.example.test`, `post.example.test`, everything below it, and `collect.example.test`, which the area does not allow. No machine on the internet has such a name, so the program is the proxy for them (`otherProxies` of the [network](runtime.md)), and it opens each line with a certificate of an authority of its own. That one lies in `infra/.data/agents-web` and stays the same until a `reset`.
- **The searches** are at `/brave`, `/tavily`, `/perplexity`, `/anthropic/v1` and `/openai/v1`. Each takes its made-up key, and refuses what the real one refuses. Brave has news, pictures and videos too, and Perplexity answers questions. A connection to another one of them has this address as its `url`.
- **http://127.0.0.1:4158/_dev** is a page with the keys, the sites and the last requests. `GET /_dev/requests` gives the same to a program: what was asked, which other hosts somebody wanted, and in `outside` how often anything went past the list. `DELETE /_dev/requests` forgets them.
- **When a search fails:** `POST /_dev/faults` with `{ "service": "brave", "fault": "busy", "times": 2 }`. The faults are `busy`, `used_up`, `away`, `inside` and `paused`; `DELETE /_dev/faults` ends them.

## An agent on a computer of its own

`packages/agent-spec/fixtures/v1/supplier-portal` lets an agent fetch 40 prices from the portal of a made-up supplier, page by page, in a [browser of its own](computer.md), and order something there after a person has said yes. The scripted model plays it, and the portal is one of the sites of the made-up web. It needs Docker with gVisor and the image `nexgile/agent-browser:dev`.

```sh
bun run agents:dev --detach --boxes --features=computers,files,web
bun packages/adk/src/cli/main.ts sign packages/agent-spec/fixtures/v1/supplier-portal --released-by person:mia@acme.test \
  --key-file infra/.data/agents-releases.pem --out infra/.data/agents-releases/finance/supplier-portal.tar.gz
```

1. Sign in to the Console as Adam Admin, activate the release under **Releases**, and start "Fetch the prices of a supplier" under **Starts**. Name an article and a number of pieces, such as `NW-1010` and 3, or leave the order out.
2. Open the run, then **Computer**: the page that the agent sees, what it does and why. **Stop** and **I do this step myself** are below the picture.
3. With an order it waits before it presses "Order". Sign in as Olivia Owner and answer in the inbox: whoever started the run cannot say yes to it.
4. At the end `prices.csv` is among the files of the run, and http://127.0.0.1:4158/_dev/portal shows what the portal has got.

`POST /_dev/portal` there changes the portal: `{ "isClosed": true }` puts the prices behind a sign-in, which the connection `portal` fills in for the agent, `{ "asksForCode": true }` asks a person for a code as well, and `{ "newLookFrom": 3 }` gives the site another look from the third page on. http://127.0.0.1:4158/_dev names the made-up account and the code.

## An agent with a shell of its own

`packages/agent-spec/fixtures/v1/data-delivery` lets an agent repair a delivery of files on a [workbench](workbench.md): it unpacks an archive, writes a script, runs it, looks at every file again, and hands out a table and the script. A second agent counts the files on a workbench of its own. The scripted model plays both. It needs Docker with gVisor and two images:

```sh
for one in general python; do docker build -f infra/agent-runtime/workbench/Dockerfile --build-arg TOOLS=$one -t nexgile/agent-workbench-$one:dev .; done
bun run agents:dev --detach --boxes --features=files,web,workbench
bun packages/adk/src/cli/main.ts sign packages/agent-spec/fixtures/v1/data-delivery --released-by person:mia@acme.test \
  --key-file infra/.data/agents-releases.pem --out infra/.data/agents-releases/finance/data-delivery.tar.gz
bun infra/dev/made-up-data-clerk.ts infra/.data/delivery.zip
```

1. The last command writes an archive with 300 tables, of which three do not fit.
2. Sign in to the Console as Adam Admin, activate the release under **Releases**, and start "Check a delivery of files" under **Starts** with a number and the archive.
3. Open the run, then **Workbench**: the commands and what they printed, the files in the folder, and what it wanted to reach. **Stop** and **Take over** are there while it works.
4. At the end `table.csv` and `repair.py` are among the files of the run, and the folder stays with the case for 14 days.

Nothing answers at the site `files.example.test` of its connection. Packages would come from the public place for Python, and only `charset-normalizer`. The example installs none.

## An agent that repairs a mistake in a repository

`packages/agent-spec/fixtures/v1/small-repair` begins with an issue and ends with a pull request ([repositories.md](repositories.md)): the agent gets a copy of the repository on a workbench, writes a test that fails, repairs the mistake, and asks before anything leaves. The scripted model plays it, and `infra/dev/fake-git-host.ts` on port 4174 is the Git server: it answers as GitHub does, with the repositories `acme/shop` and `acme/prices`. It needs Docker with gVisor and one image:

```sh
docker build -f infra/agent-runtime/workbench/Dockerfile --build-arg TOOLS=node -t nexgile/agent-workbench-node:dev .
bun run agents:dev --detach --boxes --features=files,web,workbench,connections
bun packages/adk/src/cli/main.ts sign packages/agent-spec/fixtures/v1/small-repair --released-by person:mia@acme.test \
  --key-file infra/.data/agents-releases.pem --out infra/.data/agents-releases/finance/small-repair.tar.gz
```

1. Sign in to the Console as Adam Admin, activate the release under **Releases**, and start "Repair the mistake of an issue" under **Starts** with the repository `acme/shop` and the issue `214`.
2. Sign in as Olivia Owner, who is in the team of the shop. The question "Open a pull request" stands in the inbox and beside the work under **Workbench**, with the lines that change.
3. After a yes the server checks for 20 seconds, and no box is there meanwhile. The first checks are red, because the text of the shop still has the old price. The agent repairs that and pushes once more.
4. http://127.0.0.1:4174/acme/shop shows the pull request as somebody sees it there.
5. For two pull requests out of one run, take a copy of the project whose step names a list (`repository: "${input.repositories}"`): `acme/outlet` has the same mistake.

http://127.0.0.1:4174/_dev lists what the server has and who asked for what. `POST /_dev/fault` with `{ "fault": "down" }`, `"slow"`, `"loses_answers"` or `"refuses_token"` makes it fail, `null` ends that, and `POST /_dev/comment` with `{ "repository": "acme/shop", "number": "215", "text": "…" }` writes a comment as a person would.

## The made-up document systems

`bun run agents:dev --features=knowledge` starts `infra/dev/fake-document-company.ts` on port 4172: a SharePoint, a Google Drive, a Confluence and a Notion with the documents of an IT service. The Runtime reaches them under their real names, such as `graph.microsoft.com`, through this program as a proxy (`otherProxies` of the [network](runtime.md)) and with the certificate of an authority of its own in `infra/.data/agents-documents`. So nothing goes to the real ones as long as this feature is on. With `channels` beside it, the same proxy leads to the made-up Teams, Slack and Telegram.

- **The area `finance` has four connections:** `company-sharepoint`, `company-drive`, `company-wiki` and `company-notes`. An administrator chooses a place with them under **Sources** of a knowledge base ([document-systems.md](document-systems.md)).
- **The people of the sign-in page have an account there** with the same address. All of them may open the guides of the site "IT Service". Only `owner@acme.test` and `admin@acme.test` may open its folder "Server room". Ask as `member@acme.test` for the code of the server room: the answer does not say that there is one.
- **http://127.0.0.1:4172/_dev** lists the connections and the commands that change something there. This one takes the guides away from everybody but the owner:

```sh
curl -H 'content-type: application/json' http://127.0.0.1:4172/_dev/file -d '{ "site": "/sites/it-service", "library": "Documents", "path": "Guides", "grants": [{ "person": "owner@acme.test" }] }'
```

`"grants": null` gives them back, `"rename"`, `"moveTo"`, `"remove"` and `"content"` do what they say, and `/_dev/fail` makes a system fail. `GET /_dev/requests` shows what was asked and which other hosts somebody wanted. After a new start everything is there as in the beginning, with the same ids.

- **SharePoint and Google Drive send their [notices](document-systems.md#within-minutes)** to the Runtime on this machine. `/_dev/notices` makes them behave otherwise: `{ "system": "google", "closed": true }` cannot reach the Runtime, as behind a firewall, `"lose": 3` loses the next three, `"end": true` ends them without a word, and `"again": true` sends the last one twice.

## The made-up memory services

`bun run agents:dev --features=memory,settings` starts `infra/dev/fake-memories.ts` on port 4173: a Bedrock AgentCore, an Azure AI Foundry, a Vertex AI Memory Bank, a Mem0, a Supermemory, the [own memory service of a company](own-memory-service.md) at `memory.acme.example`, and an [MCP server with tools for a memory](memory.md#the-tools-of-an-mcp-server) at `https://tools.acme.example/mcp`. They refuse what the documentation of the real ones refuses. The Runtime reaches them under their real names, such as `bedrock-agentcore.eu-central-1.amazonaws.com`, through this program as a proxy and with the certificate of an authority of its own in `infra/.data/agents-memories`. A memory service that you write on this machine can be connected too: the area `finance` may lead to `http://localhost:<port>`. Nothing goes to the real ones as long as this feature is on: every other address of Amazon's and Google's clouds and of Azure AI Foundry is refused too. Leave `memory` out to try something in a real one of them. With `chat` beside it, conversations go to Vertex AI Sessions too, when an administrator wants that ([conversations.md](conversations.md#kept-at-vertex-ai-sessions-too)).

- **http://127.0.0.1:4173/_dev** says what to type into the form of each one, its made-up key among it, and lists the commands. Only the region `eu-central-1` of Amazon and `europe-west4` of Google have the service: with another one the page says that nobody answers there.
- **http://127.0.0.1:4173/_dev/kept** shows what stands there, as somebody sees it in the pages of the cloud: every entry with its place, and every conversation. Look here after a deletion.
- **A command changes something over there.** This one corrects an entry at the service, which the Runtime then notices:

```sh
curl -H 'content-type: application/json' http://127.0.0.1:4173/_dev/change -d '{ "service": "agentcore", "id": "mem-…", "text": "Prefers an e-mail in the afternoon" }'
```

`/_dev/delete` deletes one, and `/_dev/say` is another agent that adds a message to a conversation. `/_dev/does` makes a service behave otherwise: `{ "service": "vertex", "isAway": true }`, `"answersAfterMs": 5000`, `"showsLateMs": 60000`, `"isFull": true`, `"joins": true`. The own service can also mix two people (`{ "service": "own", "mixesOwners": true }`) and take any key (`"takesAnyKey": true`), which **Try it again** then finds. With `service` alone it does again what it should.

After a new start everything is there as it was. `bun run agents:dev reset --yes` deletes it.

## The made-up page readers

`bun run agents:dev --features=files,settings` starts `infra/dev/fake-page-readers.ts` on port 4176: an Azure AI Document Intelligence, a Google Document AI and an Amazon Textract. They refuse what the documentation of the real ones refuses. The Runtime reaches them under their real names, through the program as a proxy, so no page goes to a real cloud. What stands on a page they read with the programs of this machine: the page that you send comes back, and not a made-up one.

- **`bun run models:fetch pages`** brings the small models, about 400 MB. With them the services find handwriting, tables, formulas, boxes to tick and signatures, and the area `finance` reads its scans on this machine without a service too. Without them everything finds the printed words alone.
- **http://127.0.0.1:4176/_dev** says what to type into the form of each one, its made-up key among it. Only the region `eu-central-1` of Amazon and the processor of the page at Google are there.
- **http://127.0.0.1:4176/_dev/requests** says how many pages each one has read, and which other hosts somebody wanted.
- **`/_dev/does`** makes a service behave otherwise. This one is away, and with `service` alone it does again what it should:

```sh
curl -H 'content-type: application/json' http://127.0.0.1:4176/_dev/does -d '{ "service": "google-document-ai", "isAway": true }'
```

`"answersAfterMs": 5000` makes it slow, `"next": [{ "status": 429 }]` lets it refuse the next question, and Azure can take a page and then fail (`"fails": { "code": "InternalServerError" }`).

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

## Lumina Lamps, a made-up company in several systems

Stockly is one database. For a question over several systems, `bun run company:dev` starts a whole [made-up company](made-up-company.md) beside this stack: a CRM and an ERP that do not agree with each other, and questions whose answers are known.

## Ports, and two clones on one machine

| Port | Variable |
| --- | --- |
| 4150 | `NEXGILE_DEV_AGENT_RUNTIME_PORT` |
| 4151 | `NEXGILE_DEV_BUSINESS_PORT` |
| 4152 | `NEXGILE_DEV_AGENTS_LLM_PORT` |
| 4153 | `NEXGILE_DEV_AGENTS_SIGN_IN_PORT` |
| 4154 | `NEXGILE_DEV_APPS_PORT` |
| 4155 | `NEXGILE_DEV_AGENTS_BOXES_PORT` |
| 4156 | `NEXGILE_DEV_AGENTS_MCP_PORT` |
| 4157 | `NEXGILE_DEV_BUSINESS_TLS_PORT` |
| 4158 | `NEXGILE_DEV_MADE_UP_WEB_PORT` |
| 4160 | `NEXGILE_DEV_WAREHOUSES_PORT` |
| 4166 | `NEXGILE_DEV_WEBSITE_PORT` |
| 4172 | `NEXGILE_DEV_DOCUMENT_COMPANY_PORT` |
| 4173 | `NEXGILE_DEV_MEMORIES_PORT` |
| 4174 | `NEXGILE_DEV_GIT_HOST_PORT` |
| 4175 | `NEXGILE_DEV_MODEL_MAKERS_PORT` |
| 4176 | `NEXGILE_DEV_PAGE_READERS_PORT` |
| 4180 | `NEXGILE_DEV_INDEXES_PORT` |
| 4190 | `NEXGILE_DEV_COMPANY_WAREHOUSE_PORT` |
| 4191 | `NEXGILE_DEV_COMPANY_SALESFORCE_PORT` |
| 5182 | `NEXGILE_DEV_AGENT_CONSOLE_PORT` |
| 5443 | `NEXGILE_DEV_AGENTS_PG_PORT` |
| 5446 | `NEXGILE_DEV_COMPANY_PG_PORT` |
| 5447 | `NEXGILE_DEV_COMPANY_ERP_PORT` |
| 5448 | `NEXGILE_DEV_COMPANY_SUPPORT_PORT` |

The shell comes first, then `infra/.env.local`, then the port of the table. When a port is taken, the command says which one and prints the settings for a second clone, ready to copy:

```sh
NEXGILE_DEV_AGENT_RUNTIME_PORT=4250 NEXGILE_DEV_BUSINESS_PORT=4251 NEXGILE_DEV_BUSINESS_TLS_PORT=4257 NEXGILE_DEV_AGENTS_LLM_PORT=4252 NEXGILE_DEV_AGENTS_SIGN_IN_PORT=4253 NEXGILE_DEV_APPS_PORT=4254 NEXGILE_DEV_AGENTS_BOXES_PORT=4255 NEXGILE_DEV_AGENTS_MCP_PORT=4256 NEXGILE_DEV_MADE_UP_WEB_PORT=4258 NEXGILE_DEV_WAREHOUSES_PORT=4260 NEXGILE_DEV_WEBSITE_PORT=4266 NEXGILE_DEV_DOCUMENT_COMPANY_PORT=4272 NEXGILE_DEV_MEMORIES_PORT=4273 NEXGILE_DEV_GIT_HOST_PORT=4274 NEXGILE_DEV_MODEL_MAKERS_PORT=4275 NEXGILE_DEV_PAGE_READERS_PORT=4276 NEXGILE_DEV_INDEXES_PORT=4280 NEXGILE_DEV_AGENT_CONSOLE_PORT=5282 NEXGILE_DEV_AGENTS_PG_PORT=5543 bun run agents:dev --detach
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
| `port 5182 (the console) is in use on 127.0.0.1` although `status` says that agents:dev is not running | A part was ended by force and not by `stop`, and a child of it still holds the port: the console is a `vite` that a `bun` started, and that `bun` is gone. `stop` ends only what a start recorded, so end this one yourself. On Linux `lsof -ti tcp:5182` prints its number for `kill` |
| `Runtime does not answer yet` | Wait. On a computer that reads the files for the first time, and above all on Windows, the first start can take more than a minute. The next ones take seconds |
| A part `did not answer in 3 minutes` or `ended with code …` | The message has the last lines of its log. The logs are `infra/.data/logs/agents-<part>.log` |

`reset` without `--yes` deletes nothing and lists what it would delete. It deletes the folder of the cluster only when it is a cluster of PostgreSQL or is empty.

## The example package

`packages/agent-runtime/examples/refund` is one small package that every part of the product can use for its tests. A customer asks for money back in a letter. An agent reads the letter and finds the invoice, a rule decides whether the refund is allowed, above 500 euros a person with the role `finance-lead` approves, and the refund is booked in Ledgerly with `POST /refunds` and an `Idempotency-Key`. It was built with [#1423](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1423).

| It needs | Where the stack has it |
| --- | --- |
| The connection `ledgerly` | The settings give it to the area `finance`: Ledgerly at http://127.0.0.1:4151/ledgerly. A test and a [try of a draft](try-a-draft.md#a-system-for-each-try) take the Ledgerly of a world |
| The models `main` and `reserve` | The scripted model, which the settings give to both areas |
| The role `finance-lead` | `owner@acme.test` in the area `finance` |

Its 15 test cases stand in its folder `tests`. Each names the state of Ledgerly at its start, the letter, the answers of people and what has to be true at the end:

```sh
bun test ./packages/agent-runtime/src/evals   # the package has no finding, and Ledgerly can begin each case
```

## What is not there yet

After a start the Runtime has no release: put a signed one into the folder of an area, as [above](#the-runtime). The cases of the example run in the tests of the package, against the made-up systems.
