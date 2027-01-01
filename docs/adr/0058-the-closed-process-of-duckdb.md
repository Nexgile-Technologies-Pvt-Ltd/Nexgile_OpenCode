# 0058. The parts of a question over several sources meet in DuckDB, in a process of their own that is closed before the first row

- Status: Accepted
- Date: 2027-01-01
- Decision: D58
- Decided by: dev223, in ACR-2, as the plan #2424 of the owner names DuckDB in a closed process and leaves how it is built to the developer; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2457

## Context

"Which customers of the CRM have open invoices in the ERP?" needs rows of both, and no source can reach the other (#2424). The rows meet in the service that answers: in `apps/platform-api` for Cowork, in `packages/agent-runtime` for an agent. There they may not be kept, and whoever finds a hole in the program that puts them together must not get further than these rows.

Measured on a machine with 4 cores, with 5 million orders and 500,000 customers, and with 1,000 and 1,000 rows:

| | 5 million and 500,000 rows | 1,000 and 1,000 rows |
|---|---|---|
| DuckDB 2.0.1, the whole question with its rows over the input of the process | 2.1 s, 338 MB | 29 ms, 19 of 20 under 38 ms |
| Of that the statement alone | 0.25 s | not measured alone |

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Tables for a moment in our own PostgreSQL | Writing and removing millions of rows in the database that everybody shares | Nothing new to load | Rows of customers reach the disk, its log and the backups |
| B. Our own program in TypeScript, as for questions about files (`own-tables`) | Groups, sums with 38 digits, orders of languages and partners written again by us | No library | A second engine whose answers may differ from those of a database; slow with millions of rows |
| C. DuckDB inside the service | 97 MB for each image | Quick, exact numbers | A mistake in 97 MB of C++ stands beside passwords and the rows of everybody |
| D. DuckDB in a process for each question, closed before the first row | The same 97 MB, and 125 ms to begin a process | The same, and a wall around it | A walled process needs a few lines for each system |

## Recommendation

D. A process that has begun before somebody asks takes the 125 ms away.

## Decision

D, on 2027-01-01, in `packages/data-across/src/join`.

- The process is one of `own-process` of the agent Runtime, which questions about files use already: no variables of the service, a limit of time and memory, and nobody uses it twice.
- Two walls stand, and each holds alone. DuckDB has no files, no network, no extensions and settings that nobody can change. On Linux the system itself lets the process open nothing more, and nothing of it reaches a disk. When a wall of the system does not stand, the process gets no rows.
- The last step is written by `writeQuestion` of `@nexgile/agent-ontology/questions`, as the questions to eight kinds of databases are, with DuckDB as one more. No model and no person writes SQL for it.
- DuckDB divides with numbers of 15 digits. A division of ours takes its place, and a literal with more than 38 digits is refused, because both would give a number that is nearly right.

## Consequences

- One new library, `@duckdb/node-api` 2.0.1-r.2 (MIT), with a native package for each processor. The image of platform-api grows by 100 MB to 1,618 MB, and the one of the Runtime by 99 MB to 665 MB.
- On Windows the walls of DuckDB stand alone. On macOS nothing reaches a disk, and the rest is held by DuckDB.
- A new version of DuckDB is taken after the tests of the walls and the comparison with PostgreSQL have passed with it (`packages/data-across`, `ontology-checks/__tests__/across`).

## Issues this unblocks

ACR-3 (#2458), ACR-4 (#2459), ACR-8 (#2463).

## Until accepted

Nothing waits: the choice is made, and nothing asks the process as long as `cloud.company_map` and the part `across` are off.

## How to revisit

When questions need more rows than the limits allow (6 million, 1 GB), or when a hole in DuckDB gets through the walls. An engine in the customer's house is not part of the plan #2424. A changed decision gets a new ADR that supersedes this one.
