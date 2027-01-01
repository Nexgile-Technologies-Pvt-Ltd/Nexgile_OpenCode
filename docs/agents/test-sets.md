# Test sets of a project in Studio

A project tests its agents with three kinds of tests: those by hand and those that a program [makes from the rules](make-tests.md) are files
of the package; settled cases of the company are not. There can be thousands, they come from the company's own books, and a part of them is
locked, which no file of a package can be, because everybody who improves the agent reads the package. So they stand in two tables of
Studio, `studio_test_sets` and `studio_test_cases`. The same tables hold the [sets of real runs](#sets-of-real-runs) that a Runtime sends.

The code is in `apps/platform-api/src/studio/tests`, the schemas and routes are in `packages/platform-client/src/schemas/studio-tests.ts`, and
the page is in `apps/web/src/studio/tests`.
What a file is read like, and how personal data is replaced, is in [make-tests.md](make-tests.md#tests-from-past-cases).

## Who may do what

| | Viewer | Editor | Admin, Owner |
| --- | --- | --- | --- |
| See the page and the cases that are not locked | yes | yes | yes |
| Make a set, add a file, make the tests of the rules again | no | yes | yes |
| Say who was right, change or delete a set, lock cases | only a [Studio approver](../cloud/organisations-and-roles.md#studio-approvers) | the same | yes |
| Read the locked cases | the same | the same | yes |
| [Save a set as a file](#a-set-as-a-file), without its locked cases | yes | yes | yes |
| Take in a saved file | no | yes | yes |
| Propose the decided runs of a set for the project | no | yes | yes |
| Accept or decline such a proposal of somebody else | only a Studio approver | the same | yes |

Each set has an owner, who answers its questions. This has to be somebody who may decide. While the person that a set names has left, or may
not decide any more, it has none, and the page says so until an Admin names another one. When somebody leaves, their sets are in the list
of [what they looked after](../specs/handover.md), so all of them can go to somebody else in one step.

## A file becomes cases

1. **Look** (`POST …/sets/:setId/past/look`). The answer has the columns, the first rows and a proposal of what is in which column. With the
   `reading` that a person made of it, it has the cases: a sample of 20 without personal data (those with something that may still be a name
   come first), the rows that give no case with the reason of each, and how many cases today's rule decides otherwise. **Nothing is stored.**
2. **Keep** (`POST …/sets/:setId/past`). The file is sent again with `seen`, which names exactly the cases of the look. The server reads it
   again. When the file, the reading or a rule gives other cases now, it answers 409 and nothing is kept.

The reading is stored with the set, so the next file with the same columns needs no work. The names that a person typed to have them
replaced are personal data, and are not stored.

The id of a case is made from what went in, with a secret of the set. So the same case in the next file is the same case, and nobody can
check a guess about a person against an id.

## Who was right

A case is `ready`, `open` or `left_out`. It is open when two people decided the same input in two ways, or when today's rule decides
otherwise than the person of then. Somebody who may decide says who was right:

| `who` | What the test expects from then on |
| --- | --- |
| `person` | what the person of then decided; of several decisions, the one that is named |
| `rule` | what the rule says today, in the fields that people decided. `right` can hold what the rule said on the page: when it says something else now, the answer is 409 `rule_changed`, and nothing is saved |
| `other` | what is written in `right`. A field that only some of the people decided may be left out |
| `nobody` | nothing: the case is left out |

The case keeps who said so, when, their note, and every decision of then with its day. A later file with another decision about it is noted
in the case, and asks nobody again.

## Sets of real runs

In the Console of a Runtime, somebody makes [tests of many real runs in one go](case-tests.md#many-at-once). When a second person there has agreed, the set comes here, into the project of its package, with
made-up data in the place of everybody's. It is one more test set, of the kind `runs`: each case is a whole run of a workflow, from what went in to what was done.

**It comes in parts** of at most 50 runs (`POST /api/v1/studio-link/case-sets`). The first part makes the set, and the last one says that it is whole. The same part again changes nothing, also when people have worked on the set since.
Until the set is whole, the page says how many of the runs are here. When the project has no room, the Runtime hears `full` and asks again every hour. A set whose rest stays away for 90 days is deleted.

**Is it right?** What the people of the Runtime have said comes along: a run whose end they confirmed or corrected is decided already. All others are to be looked at. An Owner, an Admin or a Studio approver goes through them:

| Press | Key | What the test expects from then on |
| --- | --- | --- |
| Right | `J` | what came out |
| Wrong | `N` | nothing yet. The form asks what would have been right: another result, other values of an action, one action more or less, or an answer in one's own words, which a model compares |
| Leave this run out | | nothing: it is no test |

The arrow keys go to the next run and to the one before. The keys are for the run that somebody has clicked, or gone to with Tab. What somebody writes stays when the page is left and opened again in the same window. When the wording alone was wrong, the sentence takes the place of the text that came out.

**Into the project.** What people have decided is still no test of the project. Somebody proposes it (`POST …/sets/:setId/change`), and somebody else accepts or declines it. Everybody who may do that in the project gets a [message](../cloud/notifications.md) that it waits, and whoever proposed it hears the answer. Nobody accepts their own proposal, Owners included, unless there is nobody else in the project who may decide. Whoever accepts reads how many
runs come, how many of them expect something else than what came out, and which ones the newest version cannot run, and accepts exactly these: when a case was changed in the meantime, the answer is 409 and they look again.
There are two ways:

| As | What becomes of the runs |
| --- | --- |
| Rows | They stay in this set, and people change them here. They run with [the tests of a release](studio-releases.md#started-from-here), beside the tests of the package. The report names them with a link to the run |
| Files | Each becomes `tests/<id>.yaml` in a new version of the package, and people change them there. A locked run stays a row, because everybody can read a file |

After that, more runs of the set can be decided and proposed. Deleting the set takes its rows out of the tests of a release. Files of the package stay.

## A set as a file

Every test set can be saved and taken in again: a set of real runs, and a set of settled cases of a rule, an agent or a workflow.

| Form | For whom |
| --- | --- |
| CSV | People with a spreadsheet. A row for each case: what went in, what came out, `is_it_right`, what is right, the note, who decided and when. The last columns, `nexgile_data_1` and on, hold the whole case for the program, packed when it is long. Leave them as they are |
| JSON lines | Programs. One JSON object in each line, with everything that Studio knows of the case. A case that is too large for the cells of a spreadsheet is saved only this way |

A locked case is in the file only when somebody saves it who may read it. The [audit log](../cloud/audit-log.md) says who saved which set, how many cases, and how many of them were locked.

**Change it in a spreadsheet.** `is_it_right` takes `right`, `wrong`, `open` and `left out`. What is right stands in the `right.` columns, and the note in `note`. What went in can be changed too. Columns that only show something, such as
`was.` and `decided_at`, count for nothing, and the page names a change there. Rows can be sorted, taken out and doubled.

**A spreadsheet changes a table when it saves it**: 480.00 becomes 480, 007 becomes 7, a day gets the form of the country, a list in one cell may become a day, and letters that its character set does not have become `?`. The last
columns say what stood in each cell, so such a cell counts as the same, and only what a person has changed is a change. The page says how many cells that were.

**Take it in.** The page shows what the file changes before anything is stored: new cases, changed cells with what stood there and what stands there now, rows that are not used with their reason, and new texts that look like personal data. Then
one press keeps exactly that; when somebody has changed the set in the meantime, the answer is 409. A case of the set that is not in the file stays. What the file says is right counts as decided by whoever takes it in. From
somebody who may not decide, such a case comes in as an open one, and the page says how many these are. A run that is a file of the package by now is not changed: change the file.

The same file taken in as a new set, in this or in another project, gives the same set again. Its runs wait for a proposal there, as those of a Runtime do.

A file has at most 10,000 cases and 64 MB, and 10 MB when it is packed for the way.

## Locked cases

**Who improves an agent must not know all the questions of its exam.** An Admin locks a share of the cases, chosen by chance, or single
ones. From then on, whoever may not decide gets two things about them: how many there are, and how many pass, fail or cannot be run. No list,
no message, no test file and no audit row says more. What no test touches is worked out without the locked cases for them, so that a locked
case cannot be seen there either.

Two things can be found out, and nothing can be done about them. Who changes a rule again and again and looks at the number each time learns
something about the cases. And who sends a file with a case that is there already hears that it is known, but they had the case before.

Only who may decide reads the locked cases. When they take them all as tests (`GET …/files?part=locked`), the audit log says so. The assistant
works with the files of the package, and they are in none.

## What runs where

**The cases of a rule run here,** in every look at the page, against the newest version: a rule is a table or an expression, and needs no
Runtime. 1,000 cases take less than a second. They work in [processes of their own](projects.md), so that nobody else waits.

**The cases of a workflow or an agent run in a Runtime,** with the tests of a release. `casesOfRelease` in `service.ts` gives those that run, in
the form of `tests/<id>.yaml`. `testRelease` of [the test report](test-report.md) takes them beside the files of the package, and its report
has only a number for each. Which cases they are depends on the set, and the page of the set says it in one sentence, **With the tests of a release**:

| Set | What runs with a release |
| --- | --- |
| of a rule, an agent or a workflow | the locked cases. The open ones do not, until somebody says so |
| the same with **Let all its cases run** | all cases that are ready |
| of real runs | all runs that somebody has taken into the project as rows |

Cases that wait for an answer or that are left out never run. A set of which nobody has said anything, and every set from before
this choice, runs only its locked cases.

**Let all its cases run** is for whoever may lock cases. The page says before how many more cases that are, and how often each of
them runs: three times with every model, and as often in the active version when there is one. A case of an agent or a workflow asks the models each time, and that
costs money. The choice changes the tests of a release, so tests that ran before do not count for the next one. It stands in the
[audit log](../cloud/audit-log.md) as `studio.tests.set_changed`, and **Let only the locked ones run** takes it back.

One run of the tests has room for 2,000 cases of test sets, with 6 MB together, because a report has at most 10 MB. The locked cases and the real runs
always run and take their room first. Of the sets of which all cases run, the open ones come in turn, one of each set, so a large set leaves room for
a small one. The cases of a set stand in the order of their ids, which are made from what is in a case, so a part of them is a sample, and the same part each time.
What has no room does not run, and it is counted: on the page of the set, on the page **Releases**, and in the field `noRoom` of the cases that a program reads.

After the tests the page of the set shows what came out of each open case: in how many of its runs it passed, and what kind of thing went wrong. This stays until
somebody changes or locks the case. Of a locked case it says nothing.

**A program gets the same cases.** `GET …/tests/files?part=release` gives exactly what an order for a Runtime takes, for a program that
runs the tests of a release itself, with `testRelease`. It needs the right to read locked cases.

**A set of real runs runs with a release too,** from the moment in which somebody has accepted its rows. An order for a Runtime takes them along with the locked cases. The file of the report has only a number
for each, as for a locked one, because it goes to many people and the package does not have the case. But they are no secret here: the page of the report shows their names, what kind of thing went wrong, and a link to the run. The same holds for
the open cases of other sets of which all run. When somebody changes a case after the tests, nobody can say any more which number was which case, and the page says so until the tests have run again.

## The page

**Tests** is a view of a project (`…/studio/projects/:projectId/tests`). It shows the sets with how many of their cases pass, the tests of
the package, and what no test touches. The address names what is open:

| Query | What it shows |
| --- | --- |
| none | all tests of the project |
| `page=new` | the form for a new set |
| `set=<id>` | one set, with its results and its cases; `cases=open`, `ready`, `locked` or `left_out` names the list. Without it, the questions come first |
| `set=<id>&cases=ready&search=<words>` | the cases of the list that have all of the words, and how many each list has |
| `set=<id>&page=file` | a file for the set: which column holds what, the cases that it gives, and the button that keeps them |
| `set=<id>&page=edit` | the title and the owner of the set |
| `page=saved` | a saved file becomes a new set |
| `set=<id>&page=saved` | what a saved file changes in the set, and the button that takes it over |

The chosen file stays in the browser and is sent again for each look, so a page that is closed leaves nothing behind. The page keeps the
cases only when they were shown for exactly what the form says: after a change, the button waits until they are shown again. A word of a
column that is no value of its field (`bezahlt` for `paid`) can be given a meaning, for columns with at most 20 different words.

**Find a case** looks at what went into a case, what people decided, what is right, the day and the note, in all cases of the set and not only in
those on the page. The names of fields are not looked at. Capital letters and accents make no difference, a day is written as 2027-02-15, and
an amount as 1200.00, 1,200.00 or 1.200,00. Whoever may not read the locked cases does not search them, and the page says so instead of
a number: else a search would tell what is in them.

What may still be a name is marked in the sample. The person ticks it, or types other names, and they are replaced everywhere. A program
cannot find every name, so the page also asks the person to read the texts.

## What no test touches

The page names the rules, the rows of their tables, the actions, the agents, the workflows and the steps that no test touches, with the tests
of the package and the cases together ([how it is found](make-tests.md#what-no-test-touches)). It also names the made tests whose rule says
something else now, and makes them again as a new version of the package. A test that a person changed stays as it is.
"Approved" is here what the file of the rule says. Whether somebody approved it in this project is a question of
[the map](map-review.md): a made test approves nothing, and a release waits for the map all the same.

The sets of real runs and the saved files stand behind the switch `studio.gaps.qua`. While it is off, a Runtime keeps its sets and sends them later, and the page shows no set of runs. Runs that are in the project already go on running with a release: a test does not go away by itself. For the same reason a set of which all cases run goes on so. Nobody can turn that on while the switch is off, and whoever may lock cases can turn it off.

The limits are in [limits.md](../cloud/limits.md).
