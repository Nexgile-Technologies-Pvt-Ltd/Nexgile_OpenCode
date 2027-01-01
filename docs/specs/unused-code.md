# Code that is probably never used

An old system carries code that nobody needs any more: programs that no job starts, routines that nothing calls, routes that no
client asks for. To recover it costs as much as to recover the rest, and its rules end up in the new system as if they were
alive. This page finds that code and leaves it out of a run of reverse engineering, by name, until a person puts it back
(DBR-8). **Nothing in your repository is changed or deleted.** To take such code out of a repository that lives on, use the
[search for code that nobody uses](../cloud/quality-searches.md) in Cowork: it reads the same list, and an agent makes small pull requests.

Code alone cannot prove that something is not used: a scheduler, a gateway or another system may start it. So the page puts two
things together:

| | Nothing in the code uses it | The code uses it, or something outside may start it |
| --- | --- | --- |
| **A list from production has not seen it** | **Probably unused**: a run leaves its file out | **Not seen**: stays in a run |
| **No list says anything about it** | **Not confirmed**: stays in a run | not listed |
| **A list has seen it, even once** | **Used**: stays in a run | **Used**: stays in a run |

| | Needs |
| --- | --- |
| Look at the code, import and remove a list, put code back | an Editor, Admin or Owner of the project |
| Read the page | everyone with a role on the project; while your organisation shows code only to people who can open it on the Git host, whoever can open the repository there |

Open **Design** and press **Open unused code**.

## Look at the code

Press **Look at the code**, for one repository at a time. The answer comes from the code graph of the project's agent
([code-graph.md](../cloud/code-graph.md)), so the agent has to be awake: press **Start the agent** when it sleeps. What it found is
kept, so the page and the runs need no agent afterwards. **Look again** after the code has changed: the page says as of which commit
it knows the code.

A piece of code is listed with the reason:

- nothing in the code uses it; or other code could use it, and nothing here does,
- only code of this list uses it (the page names which), or only tests do,
- nothing in the code reaches its file,
- it handles a message that nothing in the code sends.

**What is called by name is not claimed.** Many old systems start a program by a name that stands in a table, a file of settings or a
string. Before anything is listed, every file of the repository is searched for the name. What is named anywhere else stands under
**Named somewhere, so not claimed**, with the place, and stays in a run. For a file that nothing reaches, the name of anything that
it declares counts as well, and so does a value of an enum in C; the place then says which name stands there ("`create`, which is declared
in it, stands in …"), since it is not the file's own. Comments and texts for people do not count. A name that is put
together while the code runs, or that is only in the data of the real database, cannot be found: import a list from production.
In C and C++ the code itself counts as well, because a macro or a table of functions can use a name (`ON_MESSAGE(paging, answer_paging)`)
and the file that does need not include the one that declares it. A line that only declares the name does not count. In a Blade template of
PHP the code counts as well (`{{ short_day($at) }}`), since the graph reads a template as text.

The search for unused code in the list of findings ([quality-searches.md](../cloud/quality-searches.md)) begins with the same list. It also
asks about what is less sure, because an agent looks at each piece there; what it asks about does not appear here.

A method of a Go type that begins with a capital is listed with **Other code may use it, but nothing here does**: a library can call
it through an interface of its own.

A route counts as used by the code when a script asks for it, or a page does: by a link, a form or an address in a template, also in a JSP,
a Razor page or a Blade template (`<form action="${ctx}/orders/cancel">`). A link in a comment is none.
So does code that names the address in another way: what a server goes on with (`UseExceptionHandler("/Error")`), what it hands out
(`$"product-images/{id}"`), a menu. And so does a health probe in the settings of Kubernetes, in an image or in a script, since a gateway's list
has none of those. The line that makes, mounts or guards a route does not count, nor does a test.

A Go file that only some builds have (`scanner_darwin.go`, or one that begins with `//go:build`) is not listed either, since another
build uses it.

What a language calls without writing its name is never listed, since nobody can say that it is not used: operators
(`order != null`, `a + b`, `row[0]`), conversions, destructors, the constructors of Ruby, and what a loop, `using` or the
serialisation asks of an object (`GetEnumerator`, `each`, `readResolve`).

Triggers, tables and paragraphs of a COBOL program are never listed. Neither are lines that import something, nor, in Java,
Groovy and PHP, the methods that only read or set a field of an object (`getLogo`, `setLogo` for `logo`): libraries that write an
object as JSON, fill a form or read a row of the database call them by the name of the field. A look takes seconds for a small
repository, a minute or two for one of thousands of files, and about five for one of fifteen thousand; the page waits for it and shows what it found. A repository with
more than 50,000 files, or one whose files take longer than five minutes to search, is looked at in part, and the page says so. Files
of any size are searched, the largest last; pictures and programs are not.

## Say what production called

Press **Import a list** and choose a file. You see what it holds before anything is stored: its number of names, how many of them were
called, and those that were called most.

| The file | Its columns |
| --- | --- |
| **Addresses** of an API or of pages, from an access log or a gateway | the address (`Route`, `Path`, `URL`, `Endpoint`), with or without its method (`Method`, or `GET /orders`), and the calls |
| **Programs, jobs or scripts**, from a scheduler or from a mainframe's usage records | the name (`Program`, `Job`, `Load module`, `Transaction`, `Script`) and the calls |
| **Routines of a database**, from its statistics | the name (`Procedure`, `Function`, `Routine`), its package when it has one, and the calls |
| **Coverage of production**: LCOV, or the XML of Cobertura or JaCoCo | as the tool writes it |

The number of calls may be called `Calls`, `Count`, `Hits`, `Executions`, `Runs` and the like, also in German. In place of it, a column
with the day of the last call works too (`Last used`), where `never` means that there was none. For `03/12/2026` the other days of the
column decide which number is the month; when they do not tell, the row is refused. Rows of the same name are added up,
so a list by day or by month is fine. CSV files and Excel workbooks (`.xlsx`) are read.

Then say **where the list is from**, what it names, and its **first and last day**. If the file has a column of days, the period is filled
in. The file itself is not kept.

**A list that also has the names without a call is best.** It says of each that it was not called. A list of what was called says so of the
rest too, but only for the same kind of thing, and only when at least one of its names is in this repository: a list of another system
says nothing about this one. **A repository with several services** is no different: addresses speak of the service that has them,
and say nothing of the routes of another one. A service is a folder with a build file or a Dockerfile of its own. An address
that several of them have, such as `/health`, counts for the one with the most addresses of the list. The page names beside each list
the services that it is about; import a list for each of the others. And a list says nothing about what it cannot see: a list of jobs says nothing of the programs that the jobs
run, a list of scripts nothing of a script that it does not have (a person or a build may start that one), and coverage nothing of files that it does not have.
A script is a file of a shell, PowerShell or Perl, or one of Python, Ruby, JavaScript, PHP, Lua or R that begins with `#!` or has a
`__main__` part. It is found by the name of its file, with or without its ending (`digest.py`, `python3 /opt/desk/digest.py --all`). Tell your coverage tool to list files that were never loaded.

A coverage file confirms single functions when it names them (LCOV, JaCoCo). Some tools write none into Cobertura's format, such as
coverage.py. Then only a whole file can be confirmed, when no line of it ran.

An access log is not a table yet. For the usual format of Apache and nginx, this makes one. It drops what comes after the `?`,
since that can hold personal data:

```sh
echo 'Method,Path,Calls' > calls.csv
awk '{ gsub(/"/, "", $6); sub(/\?.*/, "", $7); n[$6 "," $7]++ } END { for (k in n) print k "," n[k] }' access.log >> calls.csv
```

Numbers and ids inside an address may stay as they are: `/orders/1047` is a call of `/orders/:id`, and an email address in it becomes
`{…}` too. A route of a gateway for everything below it, such as `/shop/**`, is called by each address below it. A list that was
written behind the gateway, where the `/shop` is gone, says nothing about it. The same goes for Istio's `prefix: /shop`, which is written
`/shop**`, since it takes `/shops` too, and for a router that hangs at an address (`app.use('/shop', router)`). Names that look like personal data are not taken over, and the page says how many.

| | At most |
| --- | --- |
| Lists of a project | 100 |
| Names of a list, after the same ones are added up | 50,000 |
| File | 10 MB |
| Files read for one person | 20 a minute |

## A period of 13 months

What runs once a year, such as year-end work, is not in a list of one month. **When a period is less than 13 months, the page warns**:
before the import, beside the list, beside each piece of code, and above everything as long as something that is left out rests on it. It
still counts, because a short list is better than none, but look through what is left out.

Lists whose periods follow each other count as one: twelve lists of a month each and one more are 13 months. A gap ends the period. A
program that ran once in twelve months is **used**.

## What a run leaves out

A file is left out of a run when **everything in it** is probably unused, and nothing in it was put back. A file with other code in it
stays in the run.

- **A long recovery run** ([recovery-runs.md](recovery-runs.md)) plans no area for these files. Its page counts and names them under
  **What is in no area**, with a link to this page. Tick **Read files too in which everything is probably never used** when you plan the
  run to have them read all the same. A file of a type that such a run never reads, such as COBOL, stands there under its type.
- **The agent** ([reverse-engineering.md](reverse-engineering.md)) shows them in the scope, with a count and the list, and asks
  whether they shall stay out. Its report has a section **Probably unused** that names what was left out and on which list and period
  that rests. A rule from code that nothing uses, but that no list confirms, says so.

**Put code back** when you know better: press **Put back** beside it. Its file is in the next run again, whatever the lists say, and it
stands under **Put back** with your name and the day. **Leave out again** takes that back. An area whose turn comes later reads what was
put back meanwhile. A file whose whole folder was left out of the plan has no area: plan a new run for it.

A long recovery run uses what the last look found and does not look again by itself. In a chat the agent looks again when the last
look is more than a day old, its machine is awake, and you may edit the project's documents.

## API

| Route | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/unused-code?repository=&view=&search=&offset=` | what is known of one repository: the last look, the lists, the counts, what a run leaves out, and 50 pieces of code of a `view` (`probably_unused`, `candidate`, `not_seen`, `used`, `kept`) |
| `POST …/unused-code/look` with `repository` | looks at the code; the answer says why there is none (`asleep`, `building`, `no_graph`, …), or that a large repository is still being looked through (`looking`): ask again |
| `PUT …/unused-code/kept` with `repository`, `file`, `name`, `in`, `kept` | puts a piece of code back, or takes that back |
| `POST …/unused-code/lists/check` with `file` | what the file holds; stores nothing |
| `POST …/unused-code/lists` with `file`, `name`, `kind`, `from`, `to` | imports it; takes an `Idempotency-Key` |
| `DELETE …/unused-code/lists/:listId` | removes a list |

`file` is `{ name, content }` with the content as base64, and `sheet` names the sheet of a workbook. A file that cannot be used is refused
with 422 `usage_list_refused` and a `reason`: `unreadable`, `old_excel`, `no_sheet`, `empty`, `too_large`, `too_many_names`, `no_name`,
`no_calls`, `calls_unread` (with the `rows`), `other_kind`, `period` or `future`. An agent reads the same with `get_code_coverage` and
`unused: true` ([mcp.md](mcp.md#get_code_coverage)).

While the kill switch `specs.unused_code` is off, the page says so, every route answers 403 `feature_disabled`, and no run leaves
anything out for this reason.
