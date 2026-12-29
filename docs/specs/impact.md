# What a spec touches

"If we change this field, what breaks?" Nexgile answers it from the code and from what your organisation has written about
that code: which programs write and read what the spec changes, which routes, jobs and tests are behind them, which rules
rest on that code, and who else works on it. The answer is kept as a report, so the approval meeting talks about the same
list.

You find it under **Impact** on the page of a spec, below its steps. **Look at what it touches** makes the first report, which
takes a few seconds. The sentence on top has the numbers: "Touches 14 files in 3 modules, 2 routes and 6 rules. No test was
found for 2 of these rules." Below it are the starting points, what could not be looked at, and the entries in groups, 50 of a group
at a time.

## Where a report starts

| Start | Where it comes from |
|---|---|
| A rule the spec changes | A criterion that is linked to a rule of a feature (**Rule changes**, [features.md](features.md)). The report starts from the lines of code the rule rests on ([rule-evidence.md](rule-evidence.md)). |
| A feature the spec links | When the spec changes none of its rules by name, the report starts from the evidence of all of them. |
| A file | The files the design names under **Modules and Files**. In a design without that section, the files it links to (**Link to code**, or **Link to code with agent**). |
| A name | What a person adds: a table (`employees`), a column (`employees.salary`), a routine. When several things have the name, the report lists them and waits for a choice. |

A report starts from at most 200 places and 50 names. A spec that has none of these gets an empty report, and the page says
how to get a starting point: add a name on the page (**Add and look**), name the files in the design, or link the rules the
spec changes. Adding, removing or choosing a name has the spec looked at again at once.

## What is in it

From the **code graph** of each connected repository, asked once for all starts:

- **Code** that uses a start, or uses such code, up to three steps away; and the **test files** among it. A test that sends a
  request to one of the routes counts as a test of the code behind the route, as near as the route is;
- **Routes** and **jobs** at the end of the chain, up to five steps away.

A column is told apart from one of the same name in another table: code that uses only the other one is not in the report.

From **Nexgile**, for the whole organisation:

- **Rules** whose evidence is in the code that is touched, or elsewhere in the same file, and their **features**;
- **Designs** and features that link or name a touched file;
- **Open specs** on the same features or files, and the **work items** of those on the same features;
- **Test cases** that check a criterion which changes one of the rules, or that a person linked to one of the rules ([tests.md](tests.md#cases-and-rules));
- **Other projects** that are connected to the same repository.

Each entry says how it was found (it writes, reads or calls; its evidence is there; it works on the same feature) and over
how many steps. The same code and the same documents always give the same report. A group lists 200 entries and counts all.

The sentence on top counts files and their folders ("modules"), routes, jobs and rules, and the rules without a test: no
live test case checks them, and no test in the code reaches the code they rest on. When that code was not looked at, the
sentence says that nobody knows it: "It is not known whether 2 of these rules have a test." In a repository without one test file
they have none, also when the machine sleeps ([hold-behavior.md](hold-behavior.md#rules-without-a-test)).

Below the starting points, **Rules without a test** lists these rules, and **Hold today's behaviour** makes the work items that
write tests for them before the spec changes anything: see [hold-behavior.md](hold-behavior.md).

**On top of the list, before the code: Looks wrong, and somebody may rely on it** (IMP-7). These are the
[oddities](oddities.md) in a file that is touched, and the rules that look wrong which the spec changes or whose code is touched.
Each says whether it is kept on purpose, to be fixed or not decided yet, and who relies on it. A place counts by its file.

**API contracts** of the spec stand below the report (IMP-4): how many of their changes break a client that works today, how many calls
in code and callers outside each touches, and the plan for them. They are read when you open the page, and are not a part of the report:
see [api-callers.md](api-callers.md#a-change-that-breaks-somebody).

## What could not be looked at

The report names every part that is missing, and shows the rest:

| It says | Why |
|---|---|
| The agent's machine sleeps | Nothing is woken for a report by itself. Somebody who may edit the spec can have it woken: the report then waits up to 15 minutes for the machine and its code graph. |
| No repository is connected | The project has none, or the design names one that is not connected. |
| The code graph is being built, is off, or the repository is too large | See [code-uses.md](code-uses.md). |
| The code is newer than its graph | The next report after the graph was built has the rest. |
| There is more than a report holds | More than 200 starts, or more code than one answer takes. |
| The code index has nothing about this file | The design names a file that is still to be written, or one that the index does not read, such as a page (`.html`) or a setting (`.yml`). Nothing starts from it. |

One thing the report does not name: a call on something whose type the code does not say, as is usual in Python
(`self._tariffs.tariff_of(line)`), has no link in the code graph and is not followed. The [Uses page](code-uses.md) of the routine lists
such calls.

## Looked at, or not affected

Whoever may edit the spec marks each entry:

- **Looked at**: you know what the change means for it.
- **Not affected**: it is on the list, but the change does not reach it. You say why, in at most 500 characters. Everybody
  who reads the spec sees the reason.

Everybody has a mark of their own, with their name and the time, so nobody's is lost when somebody else marks the same
entry. Press the button again to take your mark back (for **Not affected**, press **Take back**). **Mark 50 as looked at**
marks all open entries that a group shows, and can be taken back at once. **Show only entries that are open now** leaves out
the rest.

An entry is **open** while nobody marked it as it is now. A new report keeps the marks of the entries that are the same. An
entry whose code, wording or version changed is open again; the old mark stays below it, and says that it does not count
any more.

## In the approval

The **Approve** dialog says the same sentence as the page, how many entries nobody looked at, and whether the report is old,
with a link to the page. For the design it also says when nobody had the spec looked at yet.

By default that keeps nobody from approving. With **Impact must be looked at before the Design approval** in the spec's
approval settings, or in an approval template ([approvals.md](approvals.md)), the design cannot be approved while there is
no report, or while an entry is open that the approver may open. An entry they may not open is not held against them. An
old report warns, and does not stop the approval: whether to look again is for the approver to decide.

The report is **kept with the approval**: its entries, the marks and what it said that day, also when there is a newer one
later. An auditor opens it from the history of the approvals (**Show the report**). Nothing in it can be changed.

## When a report is old

A report is kept as it was. It says that it is old when:

- the rules, features or files the spec starts from are others now,
- the design changed,
- a commit on the default branch changed one of its files, or the branch was rewritten,
- more than 50 commits came since.

Commits are compared for the repositories whose code could be looked at. For any other, the report says under "What could not be
looked at" what is missing.

It is not made again by itself: a person presses **Look again**. The newest report of a spec is kept, and each one that an
approval was given with.

## Who sees what

Everybody who may read the spec reads its report and the marks. Editors and above have it made, and mark. A guest does not
see it; a guest who approves is told when it still has to be looked at. What is in a project you may not see is counted ("2
more you cannot open"), without a name. Test cases are named only to those who may read tests, and, where the organisation lets the agent
read only what you can open on the Git host, code of other repositories is counted only.

The Specs agent reads a report ([`get_spec_impact`](mcp.md#get_spec_impact)) and can explain an entry. It is told how many
entries are open and how many people marked each one, not who they are or why an entry is not affected: that is on the page.
It never adds an entry, leaves one out, marks one, or has a report made.

## For administrators

- The kill switch `specs.impact` turns it off ([kill-switches.md](../runbooks/kill-switches.md)).
- A person can ask 10 times a minute. Two people who ask at once wait for one report.
- The audit log has `specs.impact.asked`, `specs.impact.reported`, `specs.impact.outdated`, `specs.impact.marked` and `specs.impact.held`: ids and
  counts, never a name, a file, a rule or a reason.
- While the switch is off, the page and the line in the Approve dialog are gone, and the approval setting stops nobody.

For developers: the module is `apps/platform-api/src/specs/impact/` (described in `apps/platform-api/README.md`); the
runner's part is "What a change reaches" in [../cloud/code-graph.md](../cloud/code-graph.md).
