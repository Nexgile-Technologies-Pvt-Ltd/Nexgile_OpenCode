# The sources of the company map

One list of the systems of a company that can be asked, whoever reaches them. The ERP that is a [database of Cowork](data-connections.md) and a connection of a Runtime in the house stands there once, with both ways. The map names it by one key, and each part of the product asks the same place how to get there.

It belongs to the company map and is there when its switch, `cloud.company_map`, is on ([the switches](company-map-run.md#the-switches)). The words of this page are those of [the word list](company-map-words.md).

![Two sources with their systems, when each was read, how many entries rest on it, and that both are ready](assets/company-map-sources.webp)

## The page Sources

**Map**, **Sources** shows every source that is open for you: its system, who reaches it, when its tables were read last, how many entries of the map stand on it, and [its state](#the-states). From 8 sources on there is a search, by name, sentence and system. The page reads itself anew every 10 seconds.

A source opens with a press on its name. Its page says how a question gets there, with the state of each way and what to do when one does not work, who is responsible for it, and what is in it: schemas, tables and columns with their keys and where they lead.

What people wrote before there was a map is a place that it comes from too: under the list stands **Notes and terms**, as soon as there are some ([what becomes of them](company-map-notes.md)).

Whoever looks after the databases finds more there:

- **Connect a source** leads to the two ways: a database of Cowork, or a connection in an area of a Runtime.
- **Not in Cowork** and **Not in a Runtime** stand at a source that only one of them reaches, with a link to where the other way is added. Where Studio is switched off there are no Runtimes, and nothing is said of them.
- **Waits for your word** has what may be one, and what is not in the list yet ([below](#for-who-looks-after-it)).
- **Change** sets the name, the sentence, who is responsible, and who sees a source that only Runtimes reach. Where Cowork has a way, who sees it is set at the database.
- **Same as another one** joins two by hand, **Take it away** at a way takes them apart again, and **Take out** takes one that is not needed any more out of the list. That button is there when nothing leads to the source any more: end its connection first, under **Settings**, **Databases**.

## Connect one

For who looks after the databases. It takes about five minutes when the account is there: one that can only read, made for this alone.

1. Open **Map**, **Sources** and press **Connect a source**. Under **In Cowork** press **Connect a database**, when the platform can reach the system, or [a relay in your network](data-connections.md#a-database-inside-your-network) can. Under **Through a Runtime** press **Open the Runtimes** for a system that only your own network reaches, or of another kind ([how](../agents/connect-studio.md#the-databases-of-an-area)).
2. In the form choose the kind of system, give it the name that people use, such as `crm`, one line that says what is in it, its address and the account. Press **Connect**. An account that can change something is refused.
3. Under **What may be seen** tick the schemas and tables that may be asked, and press **Save**. Until then the source says **Nothing chosen yet**, and nobody can ask it.
4. Go back to **Map**, **Sources**. The source stands there with **Ready**. Press its name. **What is in it** has its tables and columns, with their keys.
5. Does **Waits for your word** ask whether two are one? Say so there, before entries are written: the map then has one source for the system and not two.

What comes next is [the draft](company-map-drafts.md), or [the first entry](company-map-entries.md#write-an-entry).

## For who looks after it

**What is in the list by itself.** Every database of Cowork is a source, from the minute that somebody connects it. Its name, its sentence and who may ask it come from there.

**What waits for you.** A Runtime tells which databases its areas have, if [the administrators of the area let it](../agents/connect-studio.md#the-databases-of-an-area). None of them is a source until you say so, because a Runtime in a house of its own can tell anything. You take one in, or you say that it is the same system as a source that is there.

**"These may be one".** Two connections lead to the same system when the kind of system, the machine and the database have the same names. *Sure* means: the names are the same in full. *Maybe* means: one machine is called by its short name, or the address is one that each network gives out for itself, so that two houses can have it. Nothing is joined without you.

- **They are one:** the second one becomes a way of the source. If it was a source itself, its key and its entries come along.
- **They are two:** nobody is asked about them again.
- **It was a mistake:** take the way away again. A source that had come along stands in the list again with its own key, its name, all its ways and its entries. Nothing of the other one goes with it.

Two names of one machine are not noticed (a second name, or an address on one side and a name on the other). Then you join them by hand.

**Who sees a source.** Where Cowork has a way, its rule decides: whoever may ask that database sees the source, also when a Runtime reaches it too. A source that only Runtimes reach is for those who look after the databases, until you open it for everybody who may ask databases, or for some people. Nobody else finds its name, a count or a hint. If two sources are joined, and somebody may ask only one of them, they see that one alone, with its own name, and nothing at it changes when the two are joined or taken apart.

**Who sees which rows.** At a source that Cowork reaches, whoever looks after the databases also says whose its rows are, table by table, and tries it as somebody: the same two cards as under **Settings**, **Databases** ([who sees which rows](data-rows.md)). If a source has two connections in Cowork, each has its own choice. Beside them stands how many ways around it were tried, and how many get through: the numbers are those of [the list of tries](../security/company-map-tries.md), and each try is a test.

**What is in a source.** The names of its schemas, tables and columns with their types, comments, keys and links to other tables, and how many rows a table has, as the database itself believes. Cowork reads them once a day, and when somebody presses **Check now** at the database, under **Settings**, **Databases**. Where Cowork has no way, they are what the Runtime told. Where it has one, nobody but those who look after the databases hears what a Runtime tells of the same database, not even how many tables it has, also while Cowork has not read it yet. Columns that are hidden and tables that nobody chose follow the settings of the database. No row is read for this, and none is kept.

**How many questions it gets.** Each way says how many questions it asks at once: Cowork for all people, orders by the clock and programs together, as its [budget](data-connections.md#the-budget-of-a-source) says, and a Runtime by its own setting `at_once`. The two do not know of each other, so a source with two ways can get both numbers at the same time. The page says so, and then you can lower one. It also says since when a source gives no answer, and when it answers slower than usual and therefore gets fewer questions.

**Take a source out.** That works when Cowork has no database for it any more, and when no entry of the map stands on it. Its key is never given to another source, so that no entry means another system one day.

## The states

| A way says | What it means |
| --- | --- |
| Ready | a question can go this way now |
| Being checked | somebody has just connected it |
| Nothing chosen yet | nobody has said what may be seen there |
| Does not answer | the last check did not get through, or the account can do too much |
| Paused | somebody stopped it |
| Switched off | the databases of Cowork are off for the organisation, or the area of the Runtime does not tell of its connections any more |
| Runtime is silent | nobody heard of the Runtime for 5 minutes |
| Gone | the database or the connection is not there any more |

A source is **ready** when all its ways are, **partly** ready when one is, and else not ready.

A database of Cowork that stops to answer is noticed by the first question that does not get through: it is checked at once, so the source says it within a minute, and says it again when one gets through. Without a question it is noticed by the check of the day. We do not call a warehouse every minute to see whether it is there, because it would wake up each time, and that costs the customer money.

A Runtime asks its databases every 30 seconds whether they are there, and tells it with its next message, so a source says within a minute that one of them went away or came back. Here too no warehouse in the cloud is woken up.

## For who builds on it

| What | Where |
| --- | --- |
| The page | `apps/web/src/company-map/sources/`, a tab of `apps/web/src/company-map/tabs.ts` |
| The routes | `companySources.*` in `packages/platform-client/src/schemas/company-map-sources.ts`, under `/api/v1/orgs/:orgId/company-map/sources` |
| How a question gets to a source now, or why it cannot | `waysTo(env, tx, key, asker)` in `apps/platform-api/src/company-map/sources/ways.ts` |
| Which keys somebody may see, for a list of entries | `openSources(tx, asker)` there, or `isSourceOpen` in a statement |
| What is in a source | `tablesOf` and `tableOf` in `contents.ts` |
| What waits for a word | `findSources` in `found.ts` |
| The real program is killed while somebody works on the list, and its database goes away (`KILLS=30`, `AWAY_SECONDS=30` for the long run) | `apps/platform-api/src/company-map/sources/__tests__/sources-killed.integration.ts` |
| What a Runtime tells of a real MySQL, MariaDB, Oracle, SQL Server and MongoDB | `bun run test:databases`, in `packages/agent-runtime/src/connectors/sql/__tests__` |
| Browser tests, with a real Runtime beside Cowork | `apps/web/e2e/company-map-sources.e2e.ts`, helpers in `e2e/support/company-sources.ts` |

- Reading needs the right to ask databases (`data.ask`) and, for a token, the scope `data:read`. Every change needs the right to look after them (`data.manage`) and a person: no token and no agent says that two systems are one.
- A source that somebody may not see answers 404, letter by letter like one that is not there.
- `waysTo` opens nothing. A question of Cowork still goes through `ask()` of the database with its checks, limits and record, and a question to a Runtime through the door of the Runtime.
- Every change stands in the [audit log](audit-log.md) as `company_source.*`, with the key of the source and never with an address.

### Two connections, one system

Each connection has marks: HMAC-SHA-256 over the kind of system, the machine, its port and the database, under a secret that each organisation has for itself (`packages/agent-runtime/src/connectors/sql/marks.ts`). A plain digest of `erp.example:1433/sales` could be found by trying, so there is none. The platform makes the marks of Cowork's databases when it compares and keeps them nowhere. A Runtime gets the secret from us and tells its marks; the address stays in the house. No route gives a mark to a browser.

Left out of them: the user, because two accounts of one database are one system; and `localhost` and its like, because each machine calls itself so.

### What a Runtime tells

Two messages of the [signed line](../agents/connect-studio.md) (`packages/agent-spec/src/studio-link/sources.ts`, kept by `from-runtime.ts`):

- `POST /api/v1/studio-link/sources` has all databases of all areas that tell, each time as a whole. What is not in it is gone here. The answer names those whose tables we want to know anew: never read, or read more than a day ago.
- `POST /api/v1/studio-link/source-tables` has up to 200 tables of one of them. The pages with one digest belong together and take the place of the tables before when the last one is there. A page that came twice changes nothing, and after one that got lost the tables before stay until all have come.

All of it is text from elsewhere. It has limits (500 databases, 10,000 tables of one and 50,000 of a Runtime), it makes no source, it changes none, and it keeps no database of Cowork out of the list. A Runtime that was paired anew begins with nothing. Where `cloud.company_map` is off nothing of it is kept.

### The rows

Migrations `0777_company_sources.sql` and `0782_company_source_paused.sql`: `company_sources` with its people, keys and ways, what was said not to be the same, the secret of the marks, and what Runtimes told. A source that was joined keeps its row, so it can go back as it was. Everything goes with the organisation, and what a Runtime told goes with the Runtime.

The job `company_sources.due` takes in once a minute what was connected while the switch was off. It writes nothing for an organisation whose switch is off.

## For who runs it

- **Limits:** 1,000 sources for an organisation, 20 ways for a source ([limits](limits.md)).
- **What the sources of everybody get from us** is at `/metrics`, always by `kind` (`person`, `program`) and never with the name of an organisation or a source: `data_turns_total{kind,outcome}` counts the questions that stood in line by what became of them (`taken`, `late`, `away`, `hour`, `people_only`, `gone`, `stopped`), `data_turn_wait_seconds{kind}` how long they waited, and `data_source_work_seconds_total{kind}` how long the sources worked for us. `data_sources_slow{system}` is how many get fewer questions at once because they are slower than usual. What they read, and how each question ended, stands beside it ([runbook](../runbooks/company-map.md#dashboard)).
- **Switch it off:** `cloud.company_map` ([runbook](../runbooks/kill-switches.md)). The list and its routes are gone at once; the databases of Cowork and the Runtimes work on.
