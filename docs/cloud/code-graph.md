# Code graph

Code: the engine package `packages/code-graph/`, the service `packages/server-core/src/services/code-graph/`, the tools
in `packages/session-tools-core` (`handlers/code-graph.ts`), the runner's part `apps/cloud-runner/src/code-graph.ts`, the
desktop's `apps/electron/src/main/code-graph.ts`. Decision: [ADR 0019](../adr/0019-code-graph-engine.md).

The agent can ask how code is connected instead of searching for it: what calls a function, what it calls, and what a
change to it would touch. The answers come from a graph of the repository's symbols and the links between them, built by
our own engine, [CodeGraph](https://github.com/Nexgile-Technologies-Pvt-Ltd/CodingAgent_CodeGraph) (its package is named
NxGraph). The engine reads code with parsers, not with a model, and makes no network call: code never leaves the machine
the graph is built on.

It differs from the [code index](code-index.md), which finds passages of text by words. The two are independent.

## The tools

| Tool | Answers |
|---|---|
| `nxgraph_explore` | the source of the symbols named in `query`, how one reaches the other, and what is around them |
| `nxgraph_callers`, `nxgraph_callees` | every place that uses a symbol, or everything it uses |
| `nxgraph_impact` | what a change to a symbol reaches, by distance, with a level of risk |

All of them only read, so they run in every mode, also in Plan. They are offered when this machine can run the engine,
the person has not switched them off, and (in the cloud) `cloud.code_graph` is on; otherwise neither the tools nor the
part of the prompt about them is there. The built-in skill `code-graph` says when to use which.

Links that are no calls count too: a table or data file has what reads and writes it, a program has the job steps that run
it, and `nxgraph_callees` of a program, package, job or step lists everything inside it reads, writes or runs. A job is
answered in the order of its steps, with what the procedures that it uses run (`STMTPRT … in PRINT of STMTPROC`, CIX-6). A table that the
repository uses but does not declare is found as well. The engine has these links but keeps them out of its lists of
callers, so the helper process adds them (`dataLinks` in `host.cjs`), each with the package, class or program it is in:
"RAISE_SALARY (method) - hr/payroll_api.pkb:4 — via writes, in PAYROLL_API". A name in another case is found when the code has
only one spelling of it, and the answer says how it is spelled: SQL, PL/SQL and COBOL do not tell the cases apart.

Some calls have no link, because the code does not say what it calls them on (`self._store.read_plan(line)`), which is usual in Python
and JavaScript. A list without them reads as complete: "nothing in production calls it, the risk is low". So the helper process
names them below the engine's answer (`open-calls.cjs`): for `nxgraph_callers` and `nxgraph_impact` the calls of that name in the same
family of languages, the nearest file first and tests last, with the code before the name; for `nxgraph_callees` the calls whose name this
repository declares, with where. Ten are listed. A name that more than 50 calls have (`get`, `close`) has three of them and the
advice to search, and one that more than 20 things have is left out of the callees. Calls on a module from outside of the
repository (`json.dumps`) are not counted.

An answer is always a normal result. When there is no graph yet, or none can be built, it says so in a sentence and names
the search and read tools instead: an error would teach the model to stop using the tool. The last line of an answer
says which commit or time the graph is from. Files that `.nexgileignore` hides from the agent, and files that hold
secrets, are left out of every answer.

A question about why code is as it is has a tool of its own, [`code_history`](code-history.md). It also shows the notes that
the engine finds in comments, which these four tools do not.

### Uses, for people

A project's people ask the same graph what uses a table, a column or a routine (DBR-4). `packages/code-graph/host/uses.cjs`
answers with data instead of text: each piece of code with its kind (`procedure`, `step`), file and line, how it uses the
thing (`writes`, `reads`, `calls`, `runs`, or `uses` for any other mention), through how many steps and what, and whether
it is in a test. It finds at most 5,000 and lists 200 at a time. A name that several things have answers with those things,
to choose one. No source is in an answer, and the files that are hidden from the agent are left out here too: nothing is
followed through them.

In the cloud platform-api answers from its own copy of the graph where it has one
([code-index-on-the-platform.md](code-index-on-the-platform.md)), and otherwise asks the runner of the project's agent (`codeGraph:uses`), so the machine
must run: a question never wakes it, `POST …/code-uses/start` does. Anyone with a role on the project may ask, 30 times a minute. In the web app
that is the project's **Uses in the code** page, a link to it on the Design page, and **Uses of** a routine beside a rule's lines
of code and on a component's page ([code-uses.md](../specs/code-uses.md)). All of it is hidden while `cloud.code_graph` is off.

**What a change reaches.** The impact report of a spec (IMP-1) asks once for everything the change starts from in a
repository (`codeGraph:reach`, `packages/code-graph/host/reach.cjs`): up to 200 names, line ranges and whole files. Lines stand
for the routine they are in, or for what they declare. The answer has each piece of code once, by its shortest way from any
start: code and tests up to 3 steps away, routes and jobs up to 5, because they are at the end of a chain. Each has a digest
of its own lines, so that a later report can tell whether that code changed, and each start has the engine's level of risk.
The same graph and the same starts give the same answer. On this repository's API (74,000 symbols, 292,000 links), 50 starts
took 0.5 to 2.3 seconds; the helper stops looking after 25 seconds and names the starts it did not reach.
The graph has no link for a test that sends a request, except in a language whose addresses the engine reads itself. So the answer also
names the routes that lead to each start, and the runner looks for the tests that call them the way "Who calls this API" does
(`server-core/src/services/code-graph/route-tests.ts`), with the repository's other routes at hand: `/items/${id}` calls
`/items/{id}`, not `/items/search`. The shop dotnet/eShop took a quarter of a second for this.

**Tables that look like settings.** The Configuration tables page (DBR-2) and the agent ask which tables hold limits, rates and
switches (`codeGraph:settingTables`, `packages/code-graph/host/settings.cjs`): those that code reads and none writes, and those
whose name (`T_LIMITS`) or columns (a key and a value, a rate with the day from which it holds) say so. What a script writes
outside of a routine is what the table was filled with, and code in a test does not count. Tables with a column for whose they
are (`customer_id`), logs and archives are left out. At most 50, the likeliest first, each with where it is made, its columns
and three pieces of code that read it. Values are not in the repository: a person exports them
([config-tables.md](../specs/config-tables.md)).

**Feature flags.** The page of a list of feature flags (DBR-5) and the agent ask where the code reads them (`codeGraph:flagReads`,
`packages/code-graph/host/flags.cjs`), with the names of the list, at most 2,000. A read is a flag's name between quotes, a Ruby symbol,
a member of something called like flags (`flags.newPricing`), or a constant that holds the name; for a short function that only
answers one flag, the places that call it, up to three such functions deep. The functions that are asked for these names, and
those called like it (`isFeatureEnabled`), are then looked at in the whole repository, also on an object of another name when the
graph links the call to the same method: names that the list does not have are
`unknown`, and one that is put together while the code runs is `unresolved`, with its fixed parts (`pricing-…`). This one reads
the files of the checkout beside the graph, at most 50,000 of up to 1 MB each and for 9 seconds, and says when it did not get through
(`cut`). Names, files and lines only ([feature-flags.md](../specs/feature-flags.md)).

**Code that nothing uses.** The page of code that is probably never used (DBR-8) and the agent ask what nothing in a repository uses
(`codeGraph:unused`, `packages/code-graph/host/unused.cjs`): at most 2,000 pieces, by file, each with a reason. For most languages that
is the engine's own report of functions, classes and files that nothing reaches; it knows what a framework, a test runner and an entry
point start. It says nothing of a database's routines and of mainframe programs, so those have a rule of their own: nothing is linked to
one, and its name is written nowhere else. Then every file of the checkout is searched for the names, at most 50,000, the largest last, and
for a minute, counted from when the engine's report is made (half a minute for 6,000 files): what a row of data, a file of settings or a string names is not claimed and is listed apart with the place (`named`, at
most 100). What only unused code uses is unused too, up to twelve steps deep. Triggers, tables and paragraphs are never listed. The answer also has the
routes, jobs, programs and routines that are not claimed (`startable`, at most 3,000), so that a list of what production called can say
of them that they did not run. Names, files and lines only ([unused-code.md](../specs/unused-code.md)). It has a reading process of its own,
so that other questions do not wait behind it, and at most 10 minutes. A caller waits 8 seconds: then the runner answers `building` with the
phase `looking`, goes on, and keeps the answer 10 minutes for whoever asks again.

**Batch jobs.** The page of a plan of batch jobs (DBR-6) and the agent ask for the jobs of the code (`codeGraph:jobs`,
`packages/code-graph/host/jobs.cjs`): each JCL job with the data files that its steps read and write and the programs that they
run, with those of the procedures that it runs. Which way a file goes the step's program says, or `DISP` (**Data files**, below); `&&TEMP` and names with a variable in them are left
out. The request holds the names that a scheduler runs, at most 5,000, and the answer says where the code has a program or a script
of that name. Scripts that the graph does not read (`.ksh`, `.bat`, `.cmd`, no ending) are found by their file's name in the
checkout, within bounds (`cut`), and never one that the agent may not see. A name that no file has may be a service: a folder of that
name with a build file (`pom.xml`, `package.json`, `go.mod`, …) of its own. Names, files and lines only
([batch-jobs.md](../specs/batch-jobs.md)).

**Columns.** The engine knows the columns that a `CREATE TABLE` declares (as `field` symbols, `employees::salary`), but
has no link from code to a column. The uses of a column are therefore the uses of its table, narrowed to code whose own
lines hold the column's name as a word, in any case ("found by name"). That finds a column in SQL that is spelled out. It
misses `select *`, `%ROWTYPE` and SQL that is put together at run time, and it also finds another table's column of that
name in the same statement. The answer says how many uses of the table do not name the column.

**Data files.** The engine takes from the `DISP` of a DD card whether a step reads or writes a data set, and has one symbol of it for
each job. `host/data-files.cjs` asks the COBOL programs of the step (`SELECT … ASSIGN TO`, `OPEN`; their calls too) and knows the
copies and sorts of the system. It reads at most 2,000 files in 2 seconds; without an answer the `DISP` counts. `uses` and `jobs` have it, and take a
data set for one thing of the repository. The engine's own tools, which the agent asks, do not have it yet.

**Protobuf.** The engine links Protobuf files with each other and with the code that offers and calls their services.
`host/messages.cjs` adds who names a message or an enumeration: it takes the Go made of a file for the same thing and reads the files
of other languages that bring in what is made of it, at most 2,000 in 2 seconds. `uses` has it.

**What has links.** SQL and PL/SQL files, SQL embedded in COBOL, RPG and Python, the programs and datasets of JCL steps, and
the calls from one COBOL, PL/I or RPG program to another of the same language (CIX-6). A member of a library without an
extension is read as what its first 40 lines say it is. A call into another language, such as COBOL that calls RPG, has no
link; assembler, CL and the maps of screens are not in the graph.

**MyBatis.** The engine has the statements of a mapper file (`OrderMapper.xml`) and which Java method runs which, but does not look into
their SQL. `host/mappers.cjs` does, at the end of each build, with the engine's own scanner of SQL: it writes `reads` and `writes` links
into the graph, from the statement, or from the method of an interface that has the SQL in `@Select`, `@Insert`, `@Update` or
`@Delete`, to the table. So the agent's tools and every question below have them. It puts a statement together as MyBatis does it
(`<include>`, `<where>`, `<set>`, `<trim>`, `<foreach>`) and leaves out names with `${…}` in them, except where only the
schema is one. All these links are made anew with each build. `LINKS_VERSION` in `src/index.ts` is raised when it finds other
links than before: every graph is then built again once.

**SQL in strings.** Of a program the engine reads only the SQL that is given to a database call as it stands.
`host/sql-strings.cjs` reads the strings of Java, Kotlin, Groovy, C#, Go, Python, TypeScript and JavaScript files at the end of each build, in
the same way: constants (`"INSERT INTO orders (" + COLUMNS + ")"`), text blocks and what `append` puts together, with a constant of the
same file in its place. The link goes from the constant or the routine that holds the string. In Java, Kotlin, Groovy and C# the code that names
such a constant by its class (`OrderQueries.INSERT`) is linked to it too, since the engine links a constant only within its file. A
statement counts for every table; a part of one only for a table that a script of the repository makes and whose name is no plain
word, so that a sentence is no use of a table `list`. A name with a value in it (`"orders_" + year`) is left out. A string that a page
shows to people reads nothing: one that is given to a name such as `example`, `description`, `placeholder`, `help` or `label`.

**Tables and queries without SQL.** `host/changelogs.cjs` reads the changelogs of Liquibase in YAML and XML and writes each table with
its columns into the graph, as the engine writes those of a `CREATE TABLE`: everything that knows a table of a script knows these too. A
view of a change, also one that `CREATE VIEW` in its SQL makes, becomes a view and no table.
`host/query-builders.cjs` reads the calls of jOOQ in Java, Kotlin and Groovy, and the `SimpleJdbcInsert` of Spring:
`insertInto(table("orders"))` changes the table, `from(ORDERS)` reads it. Both do it at the end of each build
([what is found and what is not](../specs/code-uses.md)).

### Endings the engine does not know

The engine reads files by their ending. The build tells it more of them (`endings` of the request, `graphEndings()` of the
table of file types, CIX-4), as if the repository's `nxgraph.json` named them: `.pkg`, `.typ`, `.vw`, `.tab`, `.syn`,
`.dml`, `.psql`, `.pgsql`, `.tsql`, `.db2` and `.hql`, all read as PL/SQL. What a repository's own `nxgraph.json` says of an
ending wins. In a Salesforce project (`sfdx-project.json` or `package.xml`) `.tab` stays what it is there, a tab. A graph
that was built before gets the files with its next update. Of a package that Oracle encoded, the graph knows the name only.

### Packages of the same repository

Code that brings in another package of the repository by its name (`import { total } from '@shop/money'`) is linked to the
source of what that package publishes. A manifest usually names a built file, which is in no repository. The engine looks for
its source below `src` with the first build folder left out, or where the package's `tsconfig.json` says. The build of a graph
has it look further (`host/packages.cjs`): each build folder and kind of module at the start of the path is left out in turn, so
`./build/dist/common/index.js` is found as `src/index.ts`. A place counts only when the repository has a file there. In a system
of 2,621 files whose shared package is published like that, this gave 104,438 links where there were 94,125.

**Python projects side by side.** Code of one project that brings in a module of another (`from st2common.util import date` in
`st2reactor/`, for the file `st2common/st2common/util/date.py`) is linked by the engine when the first project's manifest names the
other. Where a Makefile, a script or an image puts the projects together, the manifests do not say it. So a module that is found
nowhere is looked for in the folders with a `setup.py`, `setup.cfg` or `pyproject.toml` (`host/python-projects.cjs`), and counts when one
of them alone has it. In a system of 2,818 files and a dozen projects, this found the other half of the calls of a shared function.
Before that it is looked for beside the file, for programs that put a folder of their own on the path when they start: in a folder around
the file, or in one directly below such a folder that is no package or is called `lib` (`packs/examples/lib/environ.py` for
`from environ import get_environ` in `packs/examples/actions/isprime.py`). The nearest wins; two in the same place are nobody's.

## Where a graph is built, and when

| | Desktop and self-hosted server | Cloud workspace |
|---|---|---|
| One graph per | repository; its worktrees (threads) share it | connected repository, of its default branch |
| Built from | the repository's main folder | the code index's worktree (`.index/<owner>__<repo>`), where no session works |
| Kept in | `<config folder>/code-graph` | `/data/workspace/.code-graph` on the workspace's volume |
| First build | at the first question | when the repository is first checked out |
| Update | at a question, when the last comparison is 2 minutes old (and ten times as long as an update takes) | when the default branch moves, while somebody asked within 7 days; otherwise at the next question |
| Deleted | after 30 days without a question, when the folder is gone, or when switched off | when the repository is disconnected, or when switched off |

Windows refuses to delete a file that a process has open, and the process that answers keeps the graph open. It is ended
first and the deletion tried again for about 25 seconds; what is left then goes when the app starts the next time.

In the cloud, a question in Specs works in the workspace's folder, above the repositories. With one repository it is
answered from that one's graph; with several, the tools take `repository` (`owner/name`), and an answer without it lists
them. The repository's own `.nexgileignore` holds there too.

Source is always read from the asker's own checkout, so an answer shows a thread's code as it is in that thread. A file
that differs from the one the graph was built from is marked in the answer. What a thread added is not in the graph until
it is merged; the agent then reads the file.

The code of a release ([code-index.md](code-index.md#the-code-of-a-release)) has a graph of its own, made when the agent first asks about that
release (`repository` is then `owner/name@release`) and deleted after 7 days without a question.

A question is answered from the last finished graph, also while a newer one is being built. The first question about a
repository without a graph waits up to 20 seconds for it, which is enough for a small project.

## Processes and limits

The engine never runs inside the app, the runner's own process or platform-api. `packages/code-graph/host/host.cjs` runs
as a process of its own, on Node.js 22.5 or later (the desktop uses its own Electron as Node, so nothing is installed):

- **`build`**: one build or update, then it ends. One runs at a time, at low priority. It works on a copy, in
  `.nxgraph-nexgile` inside the folder it reads (Git ignores it, and it is removed at the end), and publishes the finished
  database with a rename, so a build that is killed changes nothing.
- **`serve`**: answers questions from finished graphs, opened read-only, and ends after some minutes without one.

**Minified libraries and bundles are not read** (#1281): a script or a style whose name, or whose folder's name, says so
(`d3.v6.min.js`, `xlsx.core.min.0.19.3.js`, `mermaid.esm.min/chunk-1.mjs`), and one with a line of more than 20,000
characters. A tool wrote them, they say nothing about who calls what, and the engine takes minutes for each: the graph of a
system of 1,935 files with a dozen of them was not finished after 17 minutes and takes 2 minutes without them
(`host/written-by-tools.cjs`). The code index leaves the same files out as generated.

Neither gets the app's keys: the helper's environment has only what a program needs to run. In the cloud the helper also
runs in the runner's sandbox (bubblewrap), as every command does: no network, its own processes only, the runner's files
hidden, and only the copy it reads and the graph's folder writable. Where the sandbox cannot start, no graph is built.

| Limit | Desktop | Cloud |
|---|---|---|
| Memory of a build | 35% of the computer's, 8 GB at most | what the machine has free, less 384 MB, 8 GB at most |
| Not started below | 700 MB | 700 MB (it waits up to 10 minutes for it) |
| Stopped | above its memory, or after 60 minutes | the same, and when less than 160 MB are left for the agent |
| Files | one for each 0.3 MB of its memory above 450 MB | the same |
| Workers | half the CPUs, 4 at most; one below 3.5 GB or for a repository with more files than MB of its memory | the same |
| Disk | 1 GB must stay free, plus 2.5 times the graph | the same |

In the cloud a chat keeps its agent's process after an answer, about 150 MB each, and a few of them hold the memory of a small
machine. A build that has no room ends the processes of chats that nobody works in, the longest idle first, as many as it
needs. The next message of such a chat starts it again and goes on with the conversation.

A build that failed is tried again after 10 minutes, then after twice as long each time, a day at most; one that found no room, also as
soon as there is some. One that ran out
of memory waits for a week, or for a quarter more memory. One with too many files is tried again as soon as the machine has memory for
that many: a machine that has just started has less to give. One that the system killed while it held less than four fifths of the
memory it was allowed did not fail for its size (another program had taken the memory), and is tried again after 10 minutes, too. The
graph people read stays as it was.

### Memory and time

Measured on 22 December 2026 with the engine of commit `62da4e0`, on 4 CPUs of a cloud VM limited to each size's CPUs and
to the memory a build gets there when little else runs. A shared CPU is slower, so expect more time in a workspace.

| What was built | Files, symbols, links | Limits | First build | One line changed | Peak memory | Graph |
|---|---|---|---|---|---|---|
| `packages/platform-client` | 125, 4,098, 12,387 | 1 CPU, 1.3 GB (`small`) | 18 s | | 0.4 GB | 20 MB |
| `apps/web` | 1,197, 32,848, 123,066 | 1 CPU, 1.3 GB (`small`) | 2.3 min | 21 s | 1.2 GB | 149 MB |
| `apps/platform-api` | 1,341, 47,960, 184,847 | 1 CPU, 1.3 GB (`small`) | refused after 2.5 min: `memory` | | | |
| `apps/platform-api` | the same | 2 CPUs, 3.2 GB (`medium`) | 2.8 min | 35 s | 2.2 GB | 239 MB |
| `apps/platform-api` | the same | 4 CPUs, 5.6 GB (a computer with 16 GB), two workers | 1.9 min | | 3.0 GB | 239 MB |
| This whole repository | 9,569, 250,009, 870,542 | 4 CPUs, 5.6 GB, one worker | 18 min | 2.9 min | 4.5 GB | 1.1 GB |
| DIGIT-OSS (Java and JavaScript, 24 December 2026) | 15,922, 395,843, 773,555 | 4 CPUs, 5.3 GB, one worker | 12 min | 5.5 min | 4.4 GB | 1.3 GB |

This whole repository gets one worker on the largest workspace (`large`, about 7.3 GB for a build) as well. Two would take
10.6 minutes there, but at 7.3 GB, so a little more code or a busy agent would end the build; with 5.6 GB two workers ran
out of memory. The update after one changed line was measured with two workers.

How much memory a file needs depends on its size and not only on how many there are: DIGIT-OSS has many small ones. So the limit on
files counts little for each, and a build that needs more ends itself.

An update that finds nothing changed takes 2 to 4 seconds up to 1,341 files. Below 2.5 GB a build leaves the execution flows out, so
`nxgraph_impact` names no flows there.

A workspace of the smallest size therefore gets no graph for a large repository: the agent works there as it did before,
and the build ends within its limits instead of slowing the workspace down. The agent of a project has the smallest size at
first; an owner or admin of the organisation chooses a larger one under **Settings**, **Workspaces**, **Specs agent**. Building large graphs on a machine made for it
and handing them to the workspaces is the next step for such repositories; the store's format (one database file and a
manifest) allows it.

## Switching it off

- **A person**: Settings, App, **Look code up in a code graph** (on by default). Off deletes the graphs.
- **Everyone or one organisation in the cloud**: the kill switch `cloud.code_graph`
  ([kill-switches.md](../runbooks/kill-switches.md)).

## Logs and metrics

`code_graph.ready` (the engine's version and commit), `code_graph.unavailable` (`reason`: `helper_missing`,
`node_missing`, `no_memory`), `code_graph.build` (repository, commit, mode, result, code, files, symbols, links, bytes,
seconds, peak memory) and `code_graph.reader` (the reading process ended by itself). None holds a path, a question or
code. In the cloud `runner_code_graph_build_seconds`, `runner_code_graph_errors_total{code}` and
`runner_code_graph_files` are exported ([the runner's README](../../apps/cloud-runner/README.md)).

| `code` | Meaning |
|---|---|
| `memory`, `too_large` | the repository is too large for the memory the machine can give |
| `no_memory` | the machine was busy: for 10 minutes less than 700 MB were free besides the agent's reserve |
| `interrupted` | stopped because the agent needed the memory |
| `timeout` | 60 minutes were not enough |
| `disk_full`, `not_writable` | the disk is full, or the folder cannot be written to |
| `folder_in_use`, `unsafe_folder` | the repository has its own `.nxgraph-nexgile`; the folder is a home folder or a drive |
| `engine_error`, `bad_request`, `not_started` | a fault: the next build starts from nothing |

## Updating the engine

Each build that ships nxgraph takes the newest published version first. Nothing runs on a schedule: a version published
after a build is in the next one.

| Build | Command | When GitHub Packages cannot be asked |
|---|---|---|
| Desktop release | `scripts/build.ts --release` (`release.yml`) | the build stops |
| Desktop installer for trying | `bun run build`, `bun run electron:dist*` | goes on with the repository's version and warns |
| Runner image for staging | the command in `infra/fly/staging/runners/fly.toml`, `cloud-deploy.yml` | the build stops |
| Runner image for this machine | `bun run runner:image` | goes on with the repository's version and warns |

They all run `bun run code-graph:latest` (`scripts/build/newest-code-graph.ts`) before anything is bundled. It reads the
newest version of `@nexgile-technologies-pvt-ltd/nxgraph` from GitHub Packages. When that is newer than the one in the
repository, it packs it into `packages/code-graph/vendor/`, installs it and runs the engine's tests, which build and read
real graphs (about 40 seconds, with Node.js 22.5 to 24). A version that fails them stops the build, and the version
before is put back. `packages/code-graph/src/engine.json` says which version is there.

- **Access.** GitHub Packages asks for a token also to read. On a computer that is signed in to the GitHub CLI, give it
  the scope once: `gh auth refresh -h github.com -s read:packages`. Elsewhere set `NODE_AUTH_TOKEN`. In GitHub Actions
  that is the job's own token with `packages: read`, and the package must allow this repository: the package's settings,
  **Manage Actions access**, add `Nexgile_OpenCode` with the role Read.
- **Another version.** `NXGRAPH_VERSION=2.13.1` takes that one, older or newer; `NXGRAPH_VERSION=repository` keeps the
  repository's and asks nobody. In GitHub Actions it is the repository variable of the same name.
- **The repository's version** is what `bun install`, the tests and every pull request use, without a token. A build on
  your computer that took a newer one leaves it in the working tree: commit `packages/code-graph` and `bun.lock` to make
  it the repository's too. Builds in GitHub Actions commit nothing.
- **Before it is published**, a change of the engine can be tried from a checkout of its repository
  (`scripts/vendor-code-graph.ts`, at the top).

A version with another `extractionVersion` builds every graph again; the old one is not read. A change of the helper that makes
other links of the same code raises `LINKS_VERSION` (`src/index.ts`), which does the same. Whoever may publish the
package decides what the next build ships, so the right to publish it is as strong as the right to push to `main` here.
