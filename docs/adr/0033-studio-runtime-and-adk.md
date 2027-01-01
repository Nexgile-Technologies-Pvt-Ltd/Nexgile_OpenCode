# 0033. Studio, Runtime and ADK: their names, their folders and their borders

- Status: Accepted
- Date: 2026-12-25
- Decision: D33
- Decided by: the owner in #1351 (the plan and its proposals); dev209 for the details, in AFD-1
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1353#issuecomment-8055260672

## Context

The plan #1351 adds a third product beside the coding product (Cloud) and Specs: **Studio** builds teams of business agents, the **Runtime** runs them in the customer's own cloud, and the **ADK** makes the same thing in code. 14 people start at once, and each needs one word for each thing before the first table, route or string exists.

What the code says today (`a0656ad0`):

- One web app and one API for all products (ADR 0003). `apps/web/src/shell/product-area.ts` knows two areas, `agents` and `specs`. `/o/:orgSlug/agents` is a page of the coding product.
- `FLAG_KEY_PATTERN` in `packages/platform-client/src/schemas/flags.ts` takes keys that begin with `cloud.` or `specs.`. `packages/shared/src/i18n/prefixes.ts` names an owner for each prefix of a string (ADR 0006).
- `packages/shared` and `packages/server-core` hold the coding agent: sessions, tools, the packages of model vendors. A program that runs alone at a customer must not carry them.
- `packages/db` depends on `@nexgile/shared` (`audit-writer.ts` and `jobs.ts` import `utils/redaction`), and `packages/ui` depends on `@nexgile/shared` and `@nexgile/core`.

A search for the three words found these uses:

| Word | Used already for | What follows |
|---|---|---|
| studio | A design style of artifacts (`packages/shared/src/artifacts/design-styles.ts`), and the names of two model providers in the settings | Not a route, flag, table or prefix of strings, so it is free. Write "Nexgile Studio" where a provider could be meant |
| runtime | About 50 files, for the program that runs a script (`packages/session-tools-core/src/runtime`), a session's backend (`packages/server-core/src/sessions/session-manager/agent-runtime.ts`) and a container's (`RUNNER_K8S_RUNTIME_CLASS`) | The product is "the Runtime" with a capital, its folders are `agent-runtime`. It is not the **runner** (`apps/cloud-runner`), which holds a workspace of the coding product |
| adk | Nothing | Free. Other vendors use the letters for kits of theirs, so texts say "Nexgile ADK" |

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Studio in our web app and API, a Runtime of its own at the customer, the package between them | Two programs more, a file format, a signature | Agents run when we cannot be reached, and the customer's data and accesses stay in its network | Two versions meet: a new Studio and an old Runtime |
| B. The agents run in platform-api, and reach the customer's systems through the relay (ADR 0031) | Little new to install | One deployment | Every case stops when we do. Accesses to business systems lie with us |
| C. Studio and Runtime together at the customer | One big program, with accounts and organisations again | Nothing leaves the network | Every customer runs all of platform-api, and the expert's page has a release for each customer |
| D. Only a kit: agents are code | No Studio | Developers are free | The person who knows the rules cannot read them, and nothing can be compared or checked before it runs |

## Recommendation

A. The package is the border: a file that people read, that code checks and that is signed. Everything before the signature is Studio or the ADK, and everything after it is the Runtime.

## Decision

Accepted on 2026-12-25 as proposed in AFD-1. "Not taken" names what was considered instead.

| Question | Decision | Not taken, and why |
|---|---|---|
| The word in the app and in routes | **Studio**, `/o/:orgSlug/studio`; its API is `/api/v1/orgs/:orgId/studio/...` | `agents`: it is the coding product's page. `builder`: says nothing in a list of products |
| Flag and prefix of strings | `studio.`, with `studio.enabled` first | `cloud.studio.`: Studio could not be found or turned off apart from the coding product |
| Pure packages | `packages/agent-spec` (the package's format, checks, comparison, signature), `packages/agent-ontology` (the business map) | One package: the map's readers for SQL and OpenAPI would come into every browser page that shows a workflow |
| The Runtime | `packages/agent-runtime` (the library), `apps/agent-runtime` (the program: settings, HTTP, start and stop) | Only the program: tests, `nexgile-agents dev` and Studio's Try page need the library without a server |
| The console | `apps/agent-console`, served by the Runtime | A page of `apps/web`: see below |
| The kit | `packages/adk` (TypeScript), `sdks/python` (Python), the command `nexgile-agents` | A command in `apps/test-client`: that is the desktop's own test tool and stays private |
| Studio's service | `apps/platform-api/src/studio`, in the one API of ADR 0003, tables `studio_*` | A service of its own: sign-in, organisations, rights and audit would be built twice |
| The Runtime's database | A PostgreSQL database of its own, with its own migrations in `packages/agent-runtime/migrations` | A schema in platform-api's database: the Runtime is installed where platform-api is not |
| What a builder makes | Data: an agent package of text files. Own code that reaches anything runs only in an action worker, a program of the customer that the Runtime calls (ADK-4). A script that only calculates is a file of the package and runs in a sealed box, without a network and without a secret (SBX-2, 2026-12-28) | Free code in the Runtime: nobody could say before the release what an agent may do |
| Who calls whom | The Runtime calls out to Studio for releases, and sends what the customer allows. Studio never needs a way into the network (as in ADR 0031) | Studio pushes a release: it needs an open door at every customer |

**Why the console is not a page of `apps/web`**, although ADR 0003 asks for one web app: approvals and the stop button have to work when Studio cannot be reached, and a browser inside a closed network has to load them there. `apps/web` is served by us and signs in at our API. The console is small, signs in at the Runtime with the customer's identity provider, and loads nothing from another host.

**What the new folders must not use:** `@nexgile/shared`, `@nexgile/server-core`, and any package of a model vendor except through Pi (`@earendil-works/pi-ai`). AFD-2 holds it with `scripts/__tests__/agent-packages-scope.test.ts`, which also has the table of what each folder may import. What counts is what gets into the program:

- `packages/db` loses its dependency on `@nexgile/shared`. The redaction of secrets, which imports nothing, becomes `packages/redaction`; `@nexgile/shared/utils/redaction` stays and passes it on.
- The console may take a file of `packages/ui` that reaches neither `@nexgile/shared` nor `@nexgile/core`, such as `styles/tokens.css`. It does not take the index. Its strings lie in the app itself, in the repository's format.

**Where a new file goes.** Take the first line that fits:

| The file | Its folder |
|---|---|
| Reads, writes, checks, compares or signs a package, without a network, a clock or a database | `packages/agent-spec` |
| Drafts, compares or checks entries of the business map, without a connection of its own | `packages/agent-ontology` |
| Describes an outside system that many companies have: how one signs in, its actions, their rights and examples, without calling it | `packages/agent-connectors` |
| Computes or draws a workflow as a picture, for the pages of Studio and of the Console | `packages/agent-picture` |
| Is needed while a case runs: engine, models, record, triggers, people, limits | `packages/agent-runtime` |
| Reads what a chat program sends, writes messages and cards for it, or calls it, for an agent and for Cowork alike | `packages/agent-runtime/src/chat`, which imports nothing else of the Runtime |
| Speaks to a business system | `packages/agent-runtime/src/connectors`, and only `src/gateway` calls it for an action |
| Settings, routes or start of the program at the customer | `apps/agent-runtime` |
| A page for an approver or an operator | `apps/agent-console` |
| A page for the person who builds, tests or releases | `apps/web/src/studio`, its strings under `studio.*` |
| Keeps projects, versions, releases or the list of Runtimes for an organisation | `apps/platform-api/src/studio` |
| What a developer writes or calls to make a package in code | `packages/adk` or `sdks/python` |

So a check of a workflow belongs to `packages/agent-spec`, a page of the inbox to `apps/agent-console`, and a call to a business system to `packages/agent-runtime/src/connectors`.

**Words with more than one meaning in this repository.** In code and texts of this plan: an **area** is a part of a Runtime (elsewhere a product of the web app, or a part of a Specs project, ADR 0027). A **case** is one piece of business work (elsewhere a business case, `specs.cases`). A **release** is a signed package version (elsewhere a version of the customer's software). A **run** belongs to a case (elsewhere a cloud task or a test run). A string that both products could show says the whole word: "agent release", "Runtime area".

## Consequences

- ADR 0003 stays and is extended: "one `apps/web`, Agents and Specs areas" gets a third area, and "one `apps/platform-api`, cloud and specs modules" gets a third module. The Runtime and its console are a second server and a second web app, for the customer's network only. Nexgile does not host them in version 1. The one exception is a trial with made-up data ([a Runtime for trials](../agents/trial-runtime.md), #2085), which is built and off, and is not a place for real work. A second way for real work, which a customer can choose, came later: [ADR 0041](0041-runtime-hosted-by-nexgile.md). "The modules share the database" holds for Studio, not for the Runtime. The desktop app depends on none of the new folders, as it depends on none of the cloud's.
- ADR 0006 stays and is extended: beside "Cloud" and "Specs" there is "Studio", beside `web.*`, `cloud.*` and `specs.*` there is `studio.*`, and `studio` is a route word. No existing key or route changes.
- An old Runtime meets a new Studio. The format has a version (`nexgile.agents/v1`), and Studio knows which Runtime takes which.
- The product's area "Agents" (coding agents) and the agents that Studio builds stand side by side. Texts of Studio say "business agent" where both could be meant.

## Issues this unblocks

AFD-2, STU-1, and with them every issue of #1351.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

A new record changes one of these decisions. When the owner chooses another word than **Studio** before customers have links to it, these places hold it: the route `/o/:orgSlug/studio` and its API paths and route names (`studio.*`), the flags `studio.*`, the rights and audit actions `studio.*`, the strings `studio.*` in every language, the tables `studio_*`, the stored last product of a browser (`nexgile.lastArea...`), and the folders `apps/web/src/studio`, `apps/web/e2e/studio`, `apps/platform-api/src/studio` and `packages/platform-client/src/schemas/studio.ts`. A change of the shown name alone touches only the values of the strings and `docs/agents`. The Runtime, the package's format and the kit do not hold the word, so that packages of customers stay valid, except the folder `packages/agent-runtime/src/studio-link`.
