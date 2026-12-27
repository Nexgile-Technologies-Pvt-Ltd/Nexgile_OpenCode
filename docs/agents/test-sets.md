# Test sets of a project in Studio

A project tests its agents with three kinds of tests: those by hand and those that a program [makes from the rules](make-tests.md) are files
of the package; settled cases of the company are not. There can be thousands, they come from the company's own books, and a part of them is
locked, which no file of a package can be, because everybody who improves the agent reads the package. So they stand in two tables of
Studio, `studio_test_sets` and `studio_test_cases`.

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

**The cases of a workflow or an agent run in a Runtime.** `casesAsTests` in `service.ts` gives the cases that are ready in the form of
`tests/<id>.yaml`, the open and the locked ones apart. `testRelease` of [the test report](test-report.md) takes both, and its report has only
a number for each locked one.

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

The limits are in [limits.md](../cloud/limits.md).
