# Tests: test cases, test runs and bugs

A project's **test cases** (TST-1) say how its requirements are checked: what to do, step by step, and what should
happen. Each case can name the work items and the acceptance criteria it checks, so a reviewer sees which criteria have
a test and which have none. [Test runs](#test-runs) (TST-3), [bugs](#bugs) (TST-5) and drafting by the agent (TST-2)
build on these cases.

## A test case

| Field | What it holds | Limits |
|---|---|---|
| Key | `TC-<n>`, numbered per project in the order cases are made (`TC-1`, `TC-2`, …); a deleted case's number is not reused | |
| Title | One line, required | 1 to 300 characters |
| Description, Preconditions | Markdown | 20,000 characters each |
| Steps | In order; each an **action** and an **expected result** (Markdown), both required | 1 to 50 steps, 4,000 characters each text |
| Status | **Draft** (a new case, unless another status is given), **Active** (in use: it counts on the requirements page) or **Deprecated** (kept with its history, no longer used) | |
| Default assignee | A member of the project who may write test cases, or nobody | |
| Labels | The project's work item labels, by name (a new name is added to the project's labels) | 20 per case |
| Work items | Work items of the same project, by key (`NEX-12`) or id | 50 per case |
| Acceptance criteria | `<spec slug>:<criterion id>` (`cart:2.3`), the form work items use, of a live spec of the project | 100 per case |
| Rules | Rules of the project's [feature documents](features.md), each with the limit of the rule that the case is below, at or above ([Cases and rules](#cases-and-rules)) | 20 per case, with the proposals |
| Variants | Where the project has [variants](variants.md#tests): for all, only for some countries, customers or editions, or not for some | those of the project |
| Attachments | Images and files, as on work items ([attachments.md](attachments.md)) | 20 per case |
| Test data | Rows of the project's sets of test data: made up, made harmless or real ([test-data.md](test-data.md)) | 50 rows of a table, 10 tables |

A project holds at most 5,000 test cases (deleted ones not counted). A case also has a **history** (one entry per
field a change touched, with who made it and how: a person, an agent, an automation, an MCP client or the API; the
description, preconditions and steps are recorded by their length or count, not their text) and a **discussion**
(comments of at most 4,000 characters; `@[Name](user:<id>)` mentions up to 10 people of the project, who are notified;
a comment that looks like it holds a credential is refused).

Every change carries the case's `version`: saving a case someone else changed meanwhile answers 409
`version_conflict` with the case as it is now (`details.current`), so nothing is overwritten unseen. Deleting a case
removes it from the list, search, the requirements page's counts and new test runs; its history stays, and runs that
recorded it keep their copy.

## Who may do what

Rights come from the person's role on the project ([roles.md](roles.md#tests)):

| Action | Who | What it allows |
|---|---|---|
| `tests.read` | every role (Viewer and above) | See the cases, their history and discussion, and the counts on the requirements page |
| `tests.comment` | Commenter and above | Comment on a case |
| `tests.write` | Editor and above | Create and change cases; make runs, add cases to them, start them and record results ([Test runs](#test-runs)); file, change and promote bugs ([Bugs](#bugs)) |
| `tests.manage` | Admin and Owner | Delete cases, runs and bugs; end anyone's run, give executions to testers and record on anyone's execution |

A person without a role on the project gets 404, as for anything else of a project they cannot see. A personal API
token or an OAuth client acts as its person, narrowed by its scopes: `specs:read` reads, `specs:write` also creates,
changes and comments; deleting needs a person signed in to the web app.

A person who leaves the project, or whose new role may no longer write test cases, stops being the default assignee of
its cases (history entry of source `system`). Someone else making a person the default assignee tells them (once, for all the cases of a bulk change) through
their notifications (`specs.test_case.assigned`); a mention tells the person mentioned (`specs.test_case.mentioned`).

## In the web app

The page **Tests** of a spec project (`/o/<organisation>/specs/<project>/tests`, `apps/web/src/specs/tests/`) is shown
to everyone with a role on the project while the organisation's Tests are on. Its tabs are **Test cases**,
**Test runs** ([Test runs](#test-runs)), **Bugs** ([Bugs in the web app](#bugs-in-the-web-app)), **Rules**
([Cases and rules](#cases-and-rules)), **Test data** ([test-data.md](test-data.md)), and **AI test sets** for features that use AI ([ai-features.md](ai-features.md#test-sets)): the
last run of a test set is a completed test run here, with a test case for each target that names it.

**The list** (`TestCasesPage.tsx`):

- **Search** by words of the title, in any order, or a key (`TC-12`), and filter by status, default assignee (**Me**, **No one** or a
  member) and label. **Group by** status, default assignee or label; each group's heading folds it, and **Expand all**
  and **Collapse all** fold every group. A group's count is the whole filtered list's, so **Show more** never changes it.
- The filters are in the address: a copied link, Back and a reload show the same list. A filter by the work item or
  the acceptance criterion a case checks (`?workItem=NEX-12`, `?criterion=cart:2.3`, the links of the requirements
  page) shows as a chip that removes it, and so does the one for cases without a rule or a criterion (`?rule=none`). **Clear
  filters** removes them all.
- Editors and up tick cases (or **Select every case shown**) and change them at once: **Set status**, **Set default
  assignee**, **Add labels**, **Remove a label**, then **Apply**. It is all or nothing: if a ticked case was deleted
  meanwhile, nothing changes, the case is named and unticked, and **Apply** again does the rest. More than 100 cases
  are changed in groups of 100, each all or nothing: when one is refused, the groups before it stay changed, and the
  others stay ticked. Admins and Owners also delete the ticked cases after a confirmation that says how many.
- What others change, and the cases that the agent makes beside the list, show by themselves. The list stays as long as it
  was, and ticked cases stay ticked; the same goes for the lists of runs, of a run's executions and of bugs.
- **New test case** opens the create dialog: title, status, default assignee, labels, description, preconditions and at
  least one step, checked as the API checks them before anything is sent (a double click creates one case). The new
  case's key is shown with a link to it.

**A case's page** (`TestCasePage.tsx`, `/tests/cases/<n>`):

- The title (saved when you leave the field or press Enter; Escape goes back), status, default assignee and labels.
  Description, preconditions and the steps open an editor with **Save** and **Discard**; the steps editor adds, moves
  and removes steps, each with its own labelled buttons.
- **Work items** are linked by key and unlinked; **Acceptance criteria** are picked from a spec of the project and its
  criteria, each shown with its text (a criterion the spec no longer has says so). A criterion that has **other words
  since** somebody linked the case to it says so too: whoever checked the case, and changed it if it had to be, presses
  **It still fits**. A case that was linked before 26 December 2026 does not say it for the criteria it had then. **Attachments** takes files as on
  a work item (at most 20).
- The **discussion** takes comments with mentions of the project's members (Ctrl+Enter, Cmd+Enter on macOS, sends one); **Show logs** unfolds the history.
- Every save carries the version the page read. If someone changed the case meanwhile, the page says so, keeps your
  change, and offers **Reload and apply my change again**; any other failure keeps it with **Retry**. The page reads the
  case again by itself when someone else changes it. A text that is open in its editor then still counts as the one from
  before: when the other person changed that same text, saving asks first, and does not write over theirs.
- Viewers and Commenters see the same page without the controls (Commenters may comment). Admins and Owners
  **Delete** the case after a confirmation; to keep it with its history, set it to **Deprecated** instead.
- Text from a case (titles, Markdown, comments, label names) is drawn as text and elements, never as HTML.
- **Runs** lists the case in every run, newest run first, with its result, tester and when it was finished; each one
  opens the run with this case's execution open (`CaseRuns.tsx`).

**Test runs** (`TestRunsPage.tsx`, `/tests/runs`; the tab's **Cases** and **Runs** links switch between the two lists):

- Each run with its status, owner, environment, completion (tested of total, with a bar) and the count of each
  result. **Search** by words of the name, in any order, and filter by status, owner (**Me** or a member) and when it was made (the
  last 7, 30 or 90 days); the filters are in the address.
- **New test run** (Editors and up) opens the create dialog: a name (1 to 200 characters), an environment (optional,
  such as "staging, build 2.4.1") and the cases. The picker lists the Active and Draft cases by number (a Draft case
  is shown, never ticked; Deprecated ones are not offered), with a search and a filter by label. **Select all** ticks
  every Active case that matches, up to 500, and says how many Draft cases it skipped. One tester for all, and a
  tester per ticked case that overrides it, are optional. The fields are checked before anything is sent; a double
  click makes one run, and the page opens it. A case made Draft or deleted meanwhile is left out and named.

**A run's page** (`TestRunPage.tsx`, `/tests/runs/<run id>`):

- The header shows the status, owner, environment and counts, with the actions the person may take: **Start run**
  (a Draft run), **End run** (its owner or an admin, while in progress), **Edit run**, **Export CSV** (everyone) and
  **Delete run** (an admin). Below 768 px they are in the **…** menu.
- **Edit run** changes the name and environment (and the owner, for the owner or an admin) and adds cases with the
  same picker; the run's cases show **In the run** and are never removed. If someone changed the run meanwhile, the
  dialog says so and keeps what you typed; the fields you did not touch take the new values, so saving again does not
  undo the other change.
- **End run** asks first, with the counts of each result and how many executions stay Untested; once ended, the run
  is locked and the page shows only **Export CSV**. Somebody who was writing a result at that moment is told that it was
  not recorded and keeps the words, to copy them or to **Log bug** with them. **Export CSV** downloads every execution
  whatever the page's filters, named after the run.
- The executions by case number, with a search, filters by result and tester, and **Group by** result or tester (in
  the address, so a reload or a copied link shows the same). The run's owner and admins tick executions and give
  them to a tester at once.
- An execution opens in place of the table (`ExecutionPanel.tsx`, `?execution=<id>`; Back closes it) with the case's
  title, preconditions and steps as copied into the run, and **The case changed since** with a link to the case when
  it has changed. Its tester (the owner and admins change it), its result, comment and evidence files follow.
- **Pass** saves at once. **Fail**, **Blocked**, **Skipped** and **Invalid** open **Add result**: the result, a
  comment (required; Markdown, at most 10,000 characters) and evidence files (screenshots, logs, PDF, MP4 or WebM
  recordings, at most 10), attached with the button, dropped on the form or pasted. **Save** waits for the uploads;
  **Cancel** deletes the files added in the form. Once saved, the panel moves to the tester's next Untested execution
  (or back to the run when none is left) and says so.
- A recorded execution's result changes from its menu while the run is not Completed. **Untested** asks first and
  names what it clears: the result, the comment and the evidence files.
- Who may record: the execution's tester or anyone with `tests.write` on an execution of nobody, and the run's owner
  and admins on any; the first result recorded on a Draft run starts it. Viewers and Commenters read the run, the
  results, the comments and the evidence without a control. Someone of another organisation, or without a role on
  the project, gets the not-found page.
- An execution that stands open follows the run: a result, a tester or a file that somebody else or the agent adds shows by
  itself. While you write a result it stays as it is.
- Every change carries the version the page read. If someone recorded the same execution meanwhile, the panel shows
  it as it is now and keeps your result and comment to save again.

## API

Routes under `/api/v1/orgs/:orgId` (schemas in `packages/platform-client/src/schemas/specs-tests.ts`):

| Route | Right | What it does |
|---|---|---|
| `GET /spec-projects/:projectId/test-cases` | `tests.read` | The list. Filters: `q` (words of the title, or a key such as `TC-12`), `status`, `assignee` (a person's id, `me` or `none`), `label` (a label's id), `workItem` (key or id), `criterion` (`cart:2.3`); `groupBy` `status`, `assignee`, `label` or `none` (the answer's `groups` counts the whole filtered list); `limit` up to 100, `cursor`. The answer also has `total`, the caller's `allowed` actions and, on the first page, `labels`: every label that a case of the project has |
| `POST /spec-projects/:projectId/test-cases` | `tests.write` | Create a case (201; `Idempotency-Key` supported) |
| `POST /spec-projects/:projectId/test-cases/bulk` | `tests.write` (`tests.manage` to delete) | Up to 100 `ids` and one change: `status`, `defaultAssigneeId`, `labelsAdd` and `labelsRemove`, or `delete`. All or nothing: a case that is not a live case of the project answers 404 with `details.missing` and nothing changes. `before` says what each case that changed had, with the version it got. A second request with those `versions` gives it back: a case that somebody changed or deleted since stays and is in `kept` (the **Undo** beside "3 test cases changed") |
| `GET /spec-projects/:projectId/test-criteria?specId=` | `tests.read` | `counts`: each criterion of the spec with how many **Active** cases check it (criteria with none are left out), and how many of these were linked to other words (`changed`); `criteria`: the spec's criteria now, in the document's order, each with its text cut to 300 characters (at most 2,000; the case page's picker) |
| `GET /test-cases/:caseId/attachments` | `tests.read` | The case's ready files, oldest first. Files are added with `POST /spec-projects/:projectId/attachments` (target `test_case`, `tests.write`, 20 per case) and deleted with `DELETE /attachments/:attachmentId` (the uploader within 24 hours, else `tests.write`) |
| `GET /test-cases/:caseId` | `tests.read` | A case with its steps, labels, work items and criteria (with their text in the spec now) |
| `PATCH /test-cases/:caseId` | `tests.write` | Change fields; `version` is required (409 `version_conflict`). `criteriaFit` names criteria of the case that have other words since (`changed` in the case): somebody looked, and the case still fits them. It does not go with `criteria` in one request |
| `DELETE /test-cases/:caseId` | `tests.manage` | Delete (soft); session only |
| `GET /test-cases/:caseId/history` | `tests.read` | The history, oldest first |
| `GET`, `POST /test-cases/:caseId/comments` | `tests.read`, `tests.comment` | The discussion; a new comment (201) |

Refusals: 422 `invalid_test_case` names the field and the rule in `details` (`required`, `max_chars`,
`control_characters`, `single_line`, `min_items`, `max_items`, `not_a_writer` for a default assignee who may not write
test cases, `not_in_project` for a work item or spec of another project, `not_a_criterion`); 422 `limit_reached`
(`cases_per_project`, `labels_per_project`, `comments_per_case`); 422 `secret_in_comment`, `too_many_mentions`,
`mention_not_member` for comments. Reads are limited to 600 a minute per person, writes to 120 a minute, comments to
30 a minute.

Every change writes an activity and audit entry (`specs.test_case.created`, `.updated`, `.deleted`, `.commented`,
`specs.test_cases.bulk_updated`; ids, the key, field names and statuses, never the text), which automations can
follow ([automations.md](automations.md)).

## On the requirements page

Each acceptance criterion of a spec's `requirements.md` (or `bugfix.md`) shows, after its text, how many **Active**
test cases check it: **1 test**, **2 tests**, a link to the project's test cases of that criterion
(`<project>/tests?criterion=<spec>:<criterion id>`); a criterion that no Active case checks shows **No test**, so a
reviewer sees the criteria without a test at a glance. Draft and deprecated cases, and deleted ones, do not count.

- The counts are not part of the document: its Markdown, the repository and an export are unchanged, and typing
  around them (at the end of a criterion, a new criterion, in Suggesting) leaves them after their criterion. A new
  criterion shows **No test** as soon as the checks have read it (a fraction of a second after the typing stops); one
  that somebody only suggests has no count until it is accepted, and the count of the criterion above it stands before
  the suggested words. The checks find the criteria, so their ids are the ones the test cases link to (`2.3`, a
  bugfix's `E1`).
- They follow the cases without a reload: a case made Active, deprecated, deleted or changed in bulk anywhere in the
  project updates the counts of an open page within a second (the project's event stream), and they are read again
  when the window gets the focus back.
- **2 tests, 1 to check**: one of the tests was linked when the criterion had other words. Its page says so, and the count
  goes back to **2 tests** once somebody pressed **It still fits** there, or when the criterion has its old words again.
  Spaces and capital letters are no difference. The test counts all the same.
- Everyone with a role on the project sees them (`tests.read`). A document shared with someone outside the project
  shows none, and none shows while the kill switch `specs.tests` is off. A count that cannot be read (offline, the
  server busy) is simply not shown, or keeps the last one read; the document is never held up by it.

The page reads `GET /spec-projects/:projectId/test-criteria?specId=` (above); the link and the screen reader's words
("2 tests check criterion 2.3") come with each count.

## Tests in a work item

Each line of an item's **Done when** ([work-items.md](work-items.md)) shows its tests at
its right end, on the item's page and in the sheet:

- **1 test** (green): every test passed when it ran last. **2 tests, 1 failed** or **1 blocked** (red). **1 to check**: the line has other
  words than when somebody linked the test. **1 not run yet**: no result yet, or it was skipped. **1 draft**: nobody made it Active. **No
  test**: nothing checks the line. When several are true, the worst is said. The number is the one that the Tests area and the requirements
  show; a draft, a deprecated case, a deleted run and a result on the old system do not count.
- A press on it lists the tests under the line, each with its last result, when, where and in which version. **Evidence, 2 files** and **See the
  result** open the run at that result. Whoever may write tests has **Link a test**, **Draft a test**, **Take off** and **It still fits** there.
- The circle is a person's. When all tests of a line passed, the line says **Test passed today** and offers **Tick the line**; nothing ticks it by
  itself, no agent and no token can, and the history says who did. A line that is worded anew loses its tick and keeps its tests, which are
  **to check** then. Capital letters and spaces are no difference.
- A line that Cowork tried in the running application ([run-in-cloud.md](run-in-cloud.md)) says it too: **Held when Cowork tried it in the app, 2 hours
  ago**, with **See how**, which opens the run, and **Tick the line**; or **Did not hold when Cowork tried it in the app**, whatever else is known. That is
  no test. A line without one says **Tried in the app** in the place of **No test**, and a press on it says that no test in the Tests area checks it yet. It is the last try that counts, and it is no longer said after files were changed or a change was asked
  for, for a line that has other words now, and when the pull request was closed without being merged. Of a criterion that other items do the rest of, it
  says **This item's part held when Cowork tried it in the app**: the whole criterion still needs its test.
- **Draft tests for the rest**, under the lines (not of an item of the type Test, whose own work is to write tests), opens the agent with a request for one case for each line that nothing checked: no test, no draft and no run in which it held (20 at a time). A
  press on **Tried in the app** has **Draft a test** for one line that held. The person sends it, and
  presses **Create drafts** under the answer: the cases are linked to their lines and stay drafts until somebody makes them Active.
- Before an item is set to Done, the lines that nothing checked and nobody ticked, those with a failed test and those that did not hold in the application are named; the person may go on
  ([work-items.md](work-items.md#the-page-work)).

A line of the item's own has no number. It is known by its words, so the same words in two items are two lines, and a line that is taken out and
put back has its tests again. The criteria of the requirements have the tests that the requirements page counts, for every item that they are
in. Results come without a reload when a run goes on. Somebody with a part of the project sees how many tests there are and no result, since runs are
the whole project's. While `specs.tests` is off, the lines stand without all of this.

`GET /spec-projects/:projectId/line-tests?item=SHOP-1` reads the lines of up to 50 items (`tried` of a line is what the last run found, or null), `POST` to the same address links cases to a line
(`{ item, line: { criterion, text }, add, remove }`; adding a case again says that it still fits), and `PUT /work-items/:key/ticks`
(`{ line, ticked }`) is for a signed-in person only. A line that has other words by now answers 409 `conflict` with `reason: reworded`.

## Cases from another tool

Many teams have their test cases in qTest, ALM or Zephyr. **Import** on the list (DBR-7, Editors and up) makes cases from a file that such a tool
exported, CSV or Excel (`.xlsx`). Nexgile does not connect to the tool.

1. **Choose the file.** The dialog says what it holds: the sheets, the columns with their first values, and how many cases.
2. **Say what each column is**: the case's key in the other tool and its title (both required), folder, description, preconditions,
   step, test data of a step, expected result, requirements, web address. Nexgile proposes them: first the columns that the last import from
   this tool used in this project, or else the headings that exports of the three tools usually have. Any other tool works too, under the name you give it.
   Steps can stand in rows of their own, or all in one cell, numbered or a line each. A key can count within its folder only, for ALM's
   test names.
3. **Look at the preview.** It is read again after each choice: the first cases as they will be, how many are new, updated and
   unchanged, and each row that cannot be read, with its number and the reason. Nothing is stored yet.
4. **Import.** The new cases are **drafts**, because nobody here has read them. The columns are kept for the next import from this tool
   (for the 20 tools used last).

**A row that cannot be read** leaves out its case and no other one: a case without half of its steps would look complete. A key that
comes a second time further down is left out too. The dialog lists the first 200 rows and counts all.

**The old key stays with the case**: the list and the case's page show the tool and the key, as a link when the file has an address or you gave
a pattern with `{key}`. The list's search finds a case by its old key and by its folder there. The case's page also has the folder and what the case was linked to there, as text.

**The same file again** updates the cases by their key and makes none twice. Nexgile compares each part (title, description, preconditions, steps) with
what the last import wrote:

| Changed | What happens |
|---|---|
| Only in the file | The case gets it, with an entry in its history |
| Only here | It stays as it is here |
| In both | It stays as it is here, and the dialog names the case and the part. **Take these parts from the file instead** takes the file's |
| The case was deleted here | It stays deleted. **Also bring back the test cases that were deleted here** makes a new draft |

Status, assignee, labels, work items and criteria are never changed by an import, and a part that the file has no column for stays.

**Limits**: 5,000 cases in a project (with those that are there), 50,000 rows and 10 MB in a file. A file with more new cases than the project has room for
is refused as a whole, and the dialog says how many there is room for.

**What is not kept.** The file itself is not stored. Secrets are hidden in what is stored, and personal data as the organisation's
rules say it ([personal-data.md](personal-data.md)): hidden, or the case is left out and its row named.

An import is one entry in the project's activity and in the audit log (`specs.test_cases.imported`), with counts only. It starts no
automation for its cases. Somebody with a part of the project only cannot import: cases belong to the whole project.

## Cases and rules

A criterion belongs to a spec. The rules of a system that runs already stand in [feature documents](features.md), and its tests check
these. So a case can be linked to a **rule** of a feature document as well (DBR-7).

- **The agent proposes, a person decides.** The tab **Rules** of the page Tests (`/tests/links`) says how many cases have no rule and no criterion.
  **Ask the agent for proposals** opens a chat with the request filled in. The agent reads these cases and the features, and proposes a rule
  with its reason ([`propose_test_links`](mcp.md#propose_test_links)). It leaves out a case that no rule fits.
- **Decide in groups.** The tab lists the proposals by feature and rule. Accept or decline all of a rule at once, or tick what you want and
  decide that. Editors and up decide, everyone else reads. The first 200 are listed, and the next ones follow.
- **On the case's page**, **Rules of features it checks** has the accepted ones and the proposals. Editors find a rule by its words, its ID or
  the feature's name and link it at once, or unlink one.
- **The side of a limit** (RUL-8). For a rule with a number ("free from 50 EUR", "at most 5 pieces") **This case tests** says whether the
  case is below, at or above it, or tests the rule as a whole. The number of a section ("section 3.2") is not offered.
- **Other words since** (RUL-8). A rule may say something else after a case was linked to it. The case then says so. Whoever checked it presses
  **It still fits**, or changes the case and chooses what it tests now. Until then, what the case found on
  [the system that runs today](#test-the-system-that-runs-today) does not count for the rule.
- **A declined or unlinked rule** is not proposed for the case again. A person can still link it.
- **A rule that left the document** shows "Not in the feature any more" and counts nowhere. When it comes back, so does the link.

A case has at most 20 rules, with the proposals. Each link and each decision is in the case's history and in the audit log, without the words of the rule or the
reason. Somebody with a part of the project does not see links: a rule can be of a feature that is not theirs.

**Where an accepted link counts.** [What a change touches](impact.md): the case is listed, and the rule is one with a test.
[The section **Everything of this feature**](features.md#everything-connected-to-a-feature) of the feature lists the case. [Controls](controls.md#which-tests-count): it is a test of a rule that a control is linked to. It does not
count in the figures of a requirements page, a release or a regression run, which go by criteria.

### The import and the rules in the API

| Route | Right | What it does |
|---|---|---|
| `GET /spec-projects/:projectId/test-cases/imports` | `tests.read` | The tools this project imported from, the last one first, with the columns each used |
| `POST /spec-projects/:projectId/test-cases/imports` | `tests.write` | The file as the body (`text/csv` or the type of `.xlsx`), the mapping in the query (`tool`, `sheet`, `key`, `title`, `action`, …). `check=true` stores nothing and answers what an import would do. `overwrite=true` and `again=true` as in the table above. 30 files a minute. A refusal is 400 `validation_failed` with `details.reason` |
| `GET /spec-projects/:projectId/test-cases/rule-links?documentId=` | `tests.read` | The proposals that wait, by feature and rule (the first 200, `total` with all), the features with their counts, and how many cases have no rule |
| `POST /spec-projects/:projectId/test-cases/rule-links/decisions` | `tests.write` | `decision` `accept` or `decline` for up to 200 `linkIds`; answers `decided` and `skipped` |
| `GET /spec-projects/:projectId/test-cases/rules?q=` | `tests.read` | The project's rules with all of these words, at most 50 |
| `GET /test-cases/:caseId/rules` | `tests.read` | The rules of a case |
| `PUT`, `DELETE /test-cases/:caseId/rules/:ruleId` | `tests.write` | Link a rule or accept its proposal; unlink it or decline its proposal. Both can be sent twice. `PUT` takes `{ limit, side }` (a number as the rule writes it, `below`, `at` or `above`; `limit: null` for the rule as a whole) and `{ fits: true }` for a rule with other words since. A number that the rule does not have is 422 `invalid_test_case`, rule `not_a_limit` |

`GET /spec-projects/:projectId/test-cases` takes `noRule=true` for the cases that no rule and no criterion is linked to or proposed for,
`rule=<id>` for the cases linked to a rule, and `feature=<document id>` for those linked to any rule of a feature.

## Test runs

A **test run** (TST-3) records what happened when the team checked a set of cases for one release: a name (1 to 200
characters), an optional **environment** (free text such as "staging, build 2.4.1", at most 200 characters), an
**owner** (who made it, until someone gives it to another member who may write tests) and one **execution** per case,
at most 500. A run is **Draft** when made, **In progress** once started (**Start run**, or its first result) and
**Completed** once its owner or a project admin ends it: its results, cases and details are then locked (409
`run_completed`).

- **Cases**: a run takes **Active** cases of its project only. Naming a Draft, Deprecated or deleted case (or one of
  another project) is refused with 422 `cases_not_active`, which lists each with its key and why (`details.cases`);
  with `skipInactive` they are left out instead, and the answer names them (`skipped`), so **Select all** can say how
  many Draft cases it skipped. More cases are added while the run is Draft or In progress; a case the run has already
  keeps its execution, so adding never removes or resets a result.
- **For one variant** (SCP-10): in a project with [variants](variants.md#tests) a run can be made for one country, customer or
  edition (`variant`, such as `["DE"]`; it stays what it was made for). It takes only the cases that are for it: naming
  another is refused as a Draft one is (`other_variant`), or left out with `skipInactive`. Its results are the case's latest
  ones for that variant (`variantResults` on the case).
- **The copy**: an execution copies its case's title, preconditions and steps when it is made. Editing the case later
  does not change what the run checked; the execution says **The case changed since** (`caseChanged`: the title,
  preconditions or steps differ now) or that the case was deleted (`caseDeleted`).
- **Results**: a new execution is **Untested**; a tester records **Pass**, **Fail**, **Blocked**, **Skipped** or
  **Invalid**. Every result but Pass needs a comment (Markdown, at most 10,000 characters; 422 `comment_required`
  without one). A comment that looks like it holds a credential, as a log often does, is refused (422 `secret_in_comment`), and
  the organisation's [rules for personal data](personal-data.md) hold for it as for every comment. The bug that is filed with the
  comment's words gets them as they were stored. Setting a recorded execution back to **Untested** clears its comment, its times and who recorded it,
  and deletes its evidence files in the same change. Each execution keeps when its first result was recorded (or when
  the tester began, as the web app sends it) and when its last one was, and who recorded it and how (a person, the
  agent, an MCP client or the API).
- **Evidence**: an execution takes up to 10 files that show what happened (TST-3.2): screenshots (PNG, JPEG, GIF,
  WebP), PDF, plain text and log files, Markdown, CSV, JSON, and screen recordings as **MP4** or **WebM** videos up to
  100 MB (the same limit as a document's videos; other files up to 10 MB). Whoever may record a result on the
  execution adds and deletes them, while its run is not Completed (409 `run_completed` after the end, for a delete
  too); everyone who reads the run sees and downloads them. Each file is checked by its bytes before it shows: a
  program renamed to `.webm` is refused (`type_not_allowed`) and deleted. QuickTime, AVI and HTML are refused (415).
  The execution's history counts its files as they are added and deleted. Setting the execution back to **Untested**,
  or deleting its run, deletes them. ([Attachments](attachments.md#evidence-on-test-results))
- **Testers**: each execution has a tester or nobody. A tester must be a member who may write tests. Someone given
  executions by another person is told once per batch (`specs.test_run.assigned`). A person who leaves the project, or
  whose new role may no longer write tests, stops being the tester of their Untested executions in runs that are not
  completed (history entry of source `system`); a recorded result keeps its tester.
- **Which system** (RUL-8): the run says whether it tests **the new system** (what is being built), **the old system** (the
  one that runs today) or **another system**, which has a name. A run that says nothing counts as one on the new system, as
  all runs did before. The list of runs has a filter for it, and a case's runs say it beside each result
  ([Test the system that runs today](#test-the-system-that-runs-today)).
- **Ending**: **End run** answers the counts of each result; ending a run that is not in progress answers 409
  `run_not_in_progress` (`details.status`).
- **Export**: the CSV of every execution of the run, whatever the page's filters (UTF-8 with a byte order mark,
  CRLF, its columns apart [in your spreadsheet](work-item-views.md#a-table-in-your-spreadsheet)): case, title, steps (one line each, `1. action → expected`), result, tester, comment, started, finished (by the
  clock of your computer; for a program without `timeZone` ISO 8601 in UTC), the duration in seconds and who recorded the result, which is the only name of a result whose case has no
  tester ("The agent, for …" for one that the agent recorded). A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return
  gets a leading `'`, so a spreadsheet shows it as text and never runs it as a formula. The file is named after the
  run (characters a file system refuses removed). Each download is in the audit log (`specs.test_run.exported`).
- **Deleting** a run (a project admin, in the web app) removes it from every list with its executions; its evidence
  files are deleted with it.

Who may do what in a run, besides the project role ([Who may do what](#who-may-do-what)):

| What | Who |
|---|---|
| See runs, executions and results; download the CSV | everyone with `tests.read` |
| Make a run, change its name, environment and system, add cases, start it | `tests.write` |
| Export the cases for a script, import its results (each for an execution they may record on) | `tests.read`; `tests.write` |
| Record a result on an execution of yours, or of nobody, and add or delete its evidence | `tests.write` |
| Record on another tester's execution (and change its evidence), give executions to testers, give the run to someone else, end it | the run's owner (with `tests.write`), or `tests.manage` |
| Delete a run | `tests.manage`, signed in to the web app |

Every change carries the run's or the execution's `version` (409 `version_conflict` with it as it is now in
`details.current`). Every change writes an activity and audit entry (`specs.test_run.created`, `.updated`,
`.started`, `.completed`, `.deleted`, `specs.test_execution.recorded`, `specs.test_executions.assigned`; ids, keys,
counts, results and field names, never a name, a step or a comment's text).

### Runs in the API

| Route | Right | What it does |
|---|---|---|
| `GET /spec-projects/:projectId/test-runs` | `tests.read` | The runs, newest first, with each one's result counts. Filters: `q` (words of the name), `status`, `owner` (an id or `me`), `system` (`new` also finds the runs that say nothing), `createdAfter`, `createdBefore`; `limit` up to 100, `cursor`; `total` |
| `POST /spec-projects/:projectId/test-runs` | `tests.write` | Make a run (201; `Idempotency-Key` supported): `name`, `environment`, `system` (`new`, `old` or `other`, then with `systemName`), `caseIds` (up to 500), `skipInactive`, `testerId` (one for all) and `testers` (`[{caseId, testerId}]`, one per case) |
| `GET /test-runs/:runId` | `tests.read` | The run with its counts, the caller's `allowed` actions and `mayManage` (may end it, assign and record on anyone's execution) |
| `PATCH /test-runs/:runId` | `tests.write` (a new owner: the owner or `tests.manage`) | `name`, `environment`, `system`, `systemName`, `ownerId`, with `version` |
| `DELETE /test-runs/:runId` | `tests.manage` | Delete (soft); session only |
| `POST /test-runs/:runId/cases` | `tests.write` (a `testerId`: the owner or `tests.manage`) | Add cases: `caseIds`, `skipInactive`, `testerId`; answers `added`, `already` and `skipped` |
| `POST /test-runs/:runId/start` | `tests.write` | Start a Draft run (a run in progress is left as it is) |
| `POST /test-runs/:runId/end` | the owner or `tests.manage` | End a run in progress; the answer's counts are the run's at the end |
| `GET /test-runs/:runId/executions` | `tests.read` | The executions by case number. Filters: `q` (words of the title or a key such as `TC-3`), `result`, `tester` (an id, `me` or `none`); `groupBy` `result`, `tester` or `none` (`groups` counts the whole filtered list); `limit` up to 100, `cursor`; `total` |
| `POST /test-runs/:runId/executions/assign` | the owner or `tests.manage` | `ids` (up to 500 executions of the run) and `testerId` (or null); all or nothing (404 with `details.missing`) |
| `GET /test-runs/:runId/export.csv` | `tests.read` | The CSV above; 10 a minute per person |
| `GET /test-runs/:runId/cases.csv` | `tests.read` | The cases of the run as a table for a script; 10 a minute per person |
| `POST /test-runs/:runId/results` | `tests.write` | What a script found, as a CSV file or an Excel workbook (`text/csv` or `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, at most 2 MB and 25,000 rows): answers `recorded`, `unchanged`, `refusedRows` and `refused` (the row, its case and the reason) |
| `GET /test-executions/:executionId` | `tests.read` | An execution with the case's copy, its comment, `mayRecord`, `mayAssign` and `nextUntestedId` (the next Untested execution of the same tester in the run, by case number, after this one and then from the start) |
| `PATCH /test-executions/:executionId` | `tests.write` (see the table above) | `result`, `comment`, `testerId`, with `version`; `startedAt` (when the tester began) is kept with the first result. Takes an `Idempotency-Key`: sent again after a lost answer, the result counts once and its `fileBug` files one bug |
| `GET /test-executions/:executionId/attachments` | `tests.read` | The execution's evidence files that passed their checks, oldest first (upload and delete through [the attachments routes](attachments.md#evidence-on-test-results), target `test_execution`) |
| `GET /test-cases/:caseId/executions` | `tests.read` | The case in every run, newest run first (the case page's execution history) |

Refusals: 422 `invalid_test_run` names the field and the rule (`required`, `max_chars`, `control_characters`,
`single_line`, `not_a_writer` for a tester or owner who may not write tests, `not_in_run` for a tester of a case the
run does not take, `untested` for a comment with the result Untested); 422 `cases_not_active`, `comment_required`,
`limit_reached` (`executions_per_run`, and `attachments_per_test_execution` for an 11th evidence file); 409
`run_completed`, `run_not_in_progress`, `version_conflict`; 403 for a change that needs the run's owner or an admin.

## Test the system that runs today

A team that rebuilds a system first writes down what the old one does ([rule-evidence.md](rule-evidence.md)). Before the
new one is built on these rules, somebody should have seen the old one behave like this (RUL-8). That takes three steps:
test cases for the rules, a run on the old system, and what its results say about the rules.

### Cases for the rules of a feature

A test case is linked to the rules of a [feature document](features.md) that it tests, and says for a rule with a limit where it
is: **below**, **at** or **above** it ([Cases and rules](#cases-and-rules)).

- **The section Rules** of the feature says for each rule how many test cases it has, and which limit has no case below, at or
  above it. The link opens the list with the cases of this rule. Deprecated cases do not count. A limit is a number with words
  like "at most", "from" or "maximum" beside it, or an end of a range ("8 to 64 characters"), in English, German or French.
- **Draft test cases** in the menu of a feature document has the agent write them (the skill
  [Draft test cases](skills.md#draft-test-cases), for people who may write test cases). It gets the rules that have no case
  yet, the limits with their missing sides, and the lines of code that say the rule. It writes at least one case for each
  rule, and one below, at and above each limit, with the values from the code. **Create drafts** makes them as Draft
  cases with their rules. A rule that got other words meanwhile marks its case at once; one that is gone refuses the
  proposal.

### Results on the old system

Make a run, set **Which system** to **The old system**, and run the cases by hand, with the agent or
[with a script](#run-the-cases-with-a-script).

- When every case of a rule that was run there passes, the section **Rules** says **Seen in the running system on** the date,
  beside the state of the rule. It does not confirm the rule: that a person says ([rule-evidence.md](rule-evidence.md)).
- When one fails, the rule says that the running system did something else, and an [open point](open-points.md) about the
  rule is added: either the rule or the test is wrong. The point has the rule with its lines of code, and the test with its
  comment and its evidence. One rule has one such point that waits; a later result is added to it. A person looks at both: with
  **Keep the rule** the test is wrong, so change the case; when the rule is wrong, correct it in the text.
- A result counts for the rules that the case named when it was recorded. A case that is linked later needs a new run.
  When a result is taken back, or the run, the case or the link goes, so does the mark. **Blocked**, **Skipped** and
  **Invalid** say nothing about a rule.
- **A result on the old system, or on another one, never counts as passed for the new system**: not for the last result
  of a case in the list, a criterion, a control or a release. In [parity.md](parity.md#proof), the old side is proved with a
  run on the old system and the new side with one on the new system.

### Run the cases with a script

For a system without pages (a batch program, a service, a host in a closed network) your own script or testing tool runs
the cases. **Run with a script** on the page of a run that is not Completed, for people who may write tests, has both
files.

1. **Export cases** gives a CSV file (UTF-8 with a byte order mark, commas, CRLF) with a row for each step:

   | Column | What it has |
   |---|---|
   | `case` | The number of the case, `TC-12`: what the results are matched by |
   | `step` | The number of the step, from 1 |
   | `title`, `preconditions` | Of the case, the same in each of its rows |
   | `input` | What the step does |
   | `expected` | What should happen |
   | `rules` | The rules the case tests, with the side of a limit: `REQ-3 (at 50 EUR); REQ-4` |

2. The script runs each case, compares what happens with `expected`, and writes a CSV file with these columns. Their order
   does not matter, and other columns are ignored. Who filled the table in by hand can import the Excel workbook (`.xlsx`):

   | Column | What it has |
   |---|---|
   | `case` | `TC-12` or `12` |
   | `result` | `pass`, `fail`, `blocked`, `skipped` or `invalid` (also `passed`, `failed` and `ok`), or `untested` for a case the script did not run |
   | `comment` | What happened. Every result needs one, except `pass` and `untested` |

3. **Import results** records each row as you. A row that cannot be taken is listed with its number and the reason, and the
   others are kept: a case that the run does not have, a case that is there twice, an unknown result, a comment that is missing,
   longer than 10,000 characters, or holds a credential or personal data that the organisation refuses, a case that someone else tests, or a row with more cells than the first one
   or without the cell of its result (put quotes around a text with a comma; empty cells at the end of a row may be missing, as Excel leaves them out). A row that says what the run has already changes nothing, so the script may send
   the same file again. `untested` takes nobody's result back.

**The table of the cases, filled in by hand.** Somebody can add the columns `result` and `comment` to the exported table and
import that. It has a row for each step (`step`), and the steps of a case make one result: the worst of them (`fail`, then
`blocked`, `invalid`, `skipped`, `untested`), with what was written beside any of them. A case passes when each of its steps does.
A result in the first row of a case alone is that of the case, and a case without any result was not run. Where some steps
pass and another has no result, or one that cannot be read, nothing is recorded for the case and that row is listed.

A small script in Python, for a program that reads an amount and prints the shipping cost:

```python
import csv, subprocess

cases = {}
with open("cases.csv", encoding="utf-8-sig", newline="") as f:
    for row in csv.DictReader(f):
        cases.setdefault(row["case"], []).append(row)

with open("results.csv", "w", encoding="utf-8", newline="") as f:
    out = csv.writer(f)
    out.writerow(["case", "result", "comment"])
    for number, steps in cases.items():
        wrong = []
        for step in steps:
            printed = subprocess.run(["./shipping", step["input"]], capture_output=True, text=True).stdout.strip()
            if printed != step["expected"]:
                wrong.append(f"Step {step['step']}: expected {step['expected']}, was {printed}")
        out.writerow([number, "fail" if wrong else "pass", "; ".join(wrong)])
```

A script with a personal API token can do the same without the web app:

```sh
API=https://<your address>/api/v1/orgs/<organisation id>/test-runs/<run id>
curl -H "Authorization: Bearer $TOKEN" "$API/cases.csv" -o cases.csv
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: text/csv" --data-binary @results.csv "$API/results"
```

A cell of the exported file that starts with `=`, `+`, `-` or `@` has a `'` in front, as in every export. A file that is no
table, is an old (`.xls`) or locked workbook, lacks a column or has one twice, or has more than 25,000 rows is refused as a whole
(400 `validation_failed`, `details.reason`: `not_a_table`, `unreadable`, `old_excel`, `locked`, `too_large`, `column_missing`,
`column_twice`, `too_many_rows`).

### Never on production

**Run with agent** fills in and sends forms, so its dialog asks you to confirm that the address is a test system, each
time and again for another address (422 `invalid_agent_run`, rule `not_confirmed`, without it). The environments of the
project's `.nexgile/browser.json` are offered there once the agent's workspace has the file. One with the kind `production`
cannot be chosen, and an address that belongs to it cannot be used; nor can one with the kind `local`, a developer's
computer, which the agent does not reach. The platform reads the file again before each case: when
the address or the environment is production there, the agent run ends before it opens a page (`production_environment`), and
the cases stay Untested. With `*.shop.example` as production and `staging.shop.example` as staging, staging may be tested.

## Bugs

A **bug** (TST-5) records something wrong that a test found, until the work that fixes it is done. It is filed from a
result, from an execution, from a run or on its own, and then promoted to work items.

| Field | What it holds | Limits |
|---|---|---|
| Key | `BUG-<n>`, numbered per project in the order bugs are filed; a deleted bug's number is not reused | |
| Description | Markdown: what went wrong, the steps, what was expected and what happened. Required | 1 to 20,000 characters |
| Title | One line, optional: without one, lists show the description's first line (a heading or list marker left out) | 300 characters |
| Status | **Unresolved** (new), **Planned** (a work item is linked), **Declined** (with a reason; never changed by itself) or **Resolved** | reason 2,000 characters |
| Assignee | A member of the project who may write tests, or nobody | |
| Reporter | Who filed it (for the agent's bugs, the person the agent acts for) | |
| Found in | The run, the execution and the case it was filed from, each optional | |
| Evidence | The execution's evidence files when the bug was filed: links to the same files, not copies, so the bug shows those still there | 10 |
| Work items | The work items it is planned in, linked or made from the bug | 20 per bug |
| Files | Images and files of its own, as on a work item ([attachments.md](attachments.md)) | 20 per bug |

A project holds at most 20,000 bugs (deleted ones not counted). A bug has a **history** (one entry per field a change
touched, with who made it and how; the description is recorded by its length, never its text) and a **discussion**
(comments as on a test case: at most 4,000 characters, mentions, a comment that looks like it holds a credential
refused). The bug's own title, description and reason follow the same rules as a result's comment: a credential is refused (422
`invalid_test_bug`, rule `secret`), and the organisation's [rules for personal data](personal-data.md) hold. Every change carries the bug's `version` (409 `version_conflict` with the bug as it is now in
`details.current`). Deleting a bug (a project admin, signed in to the web app) removes it from every list.

### Filing a bug

- **Report & file bug**: a result other than Pass and Untested, saved with a bug in one change (`fileBug` on the
  execution's `PATCH`, with the bug's description, and its title and assignee if given). Either both are saved or
  neither: a bug without a description is refused with 422 `invalid_test_bug` and the result is not saved either. A
  `fileBug` with Pass or Untested is refused (rule `result`).
- **Log bug** on an execution, and **+ Bug** on a run: `POST …/test-bugs` with `executionId` or `runId`. From an
  execution, the bug keeps its run, its case and its evidence; from a run, the run only.
- **On its own**: `POST …/test-bugs` with neither.
- **By the agent**: the MCP tool `file_bug` of Ask the agent ([Search and MCP](#search-and-mcp)).
- **From a rule that looks wrong** (RUL-4): **Fix the code** on its open point files a bug titled "REQ-BIL-014 should be: …",
  with the rule, its files and lines, what is right, why, and the way back to the point
  ([open-points.md](open-points.md#a-rule-that-looks-wrong)). Once it is resolved and the code changed, the rule gets its new words.

A new assignee other than the person acting is told through their notifications (`specs.test_bug.assigned`). Whoever had
the bug is told that it is somebody else's or nobody's now, while it is Unresolved or Planned (`specs.test_bug.unassigned`,
in the app). A mention in the bug's discussion tells the person mentioned (`specs.test_bug.mentioned`; never the comment's text).

### Promote to work item

**Promote** links the bug to the work that fixes it, which moves an Unresolved bug to Planned:

- **Link** an existing work item of the same project (`{ "workItem": "NEX-12" }`, a key or an id).
- **Create** a new one (`{ "create": true }`): a work item of type `bug` in the project's backlog, titled
  `BUG-<n>: <the bug's title>`, whose description says which bug it was made from (with a link back), what went wrong, the case's steps and
  preconditions, the expected result and the actual one (the result and its comment); its acceptance criterion is that
  the case passes when it is run again. Making one needs the right to create work items (`specs.workItem.write`, Editor
  and above) besides `tests.write`: 403 without it, and nothing is made. When two people press the button at one moment,
  one item is made; the second person is told and sees it, and may press again if the bug needs another one.

A bug is planned in at most 20 work items (422 `limit_reached`, `work_items_per_bug`). Removing the last link moves a
Planned bug back to Unresolved. A deleted work item stays on the bug as a link to a deleted item. The work item's page
is described in [work-items.md](work-items.md#bugs-from-tests).

### Resolved by itself

When a linked work item moves to Done, is canceled or is deleted, or a link is removed, an Unresolved or Planned bug
whose **live** linked work items (not canceled, not deleted) are all Done becomes **Resolved**, with a comment that the
fix still needs a retest ("Resolved by itself: every linked work item is done (NEX-12). Retest the fix to confirm it,
and set the bug back to Unresolved if it still fails."). Its history names the source `automation`. So:

- One linked item Done and another In progress: the bug stays Planned until the second is Done too.
- A **Declined** bug never changes by itself, nor does one that is already Resolved.
- A bug with no live linked item (each canceled or deleted) is left as it is.
- Linking an item that is already Done moves the bug to Planned and does not resolve it: the item's next move to Done
  does, or a person.
- A person may set any status by hand, Resolved and Unresolved included.

The work is done by the subscriber `tests.bug-resolution` of the project's activity (a job of kind
`specs.activity.tests.bug_resolution`, run by platform-api's worker), a few seconds after the change.

### Who may do what with bugs

| What | Who |
|---|---|
| See bugs, their work items, history, discussion and files | everyone with `tests.read` |
| Comment | `tests.comment` (Commenter and above) |
| File, change, decline, assign, link and unlink work items, add files | `tests.write` (Editor and above) |
| Make a work item from a bug | `tests.write` and `specs.workItem.write` |
| Delete a bug | `tests.manage` (Admin and Owner), signed in to the web app |

Every change writes an activity and audit entry (`specs.test_bug.created`, `.updated`, `.resolved`, `.deleted`,
`.commented`; ids, keys, statuses and field names, never a title, a description or a comment's text).

### Bugs in the web app

The page **Tests** has a third tab, **Bugs** (`/tests/bugs`, `TestBugsPage.tsx`), and each bug its page
(`/tests/bugs/<n>`, `TestBugPage.tsx`, TST-5.2).

- **The list**: each bug with its key and title, status, assignee, reporter, where it was found (the run, the case and
  the execution's result) and when it was filed, newest first. **Search** by words of the title and description, in any order, or a
  key (`BUG-3`), and filter by status, assignee (**Me**, **Nobody** or a member) and reporter (**Me** or a member). The
  search and the filters live in the address (`?q=&status=&assignee=&reporter=`), so a copied link, a reload and Back
  show the same list. People with `tests.write` file a bug found outside a run with **New bug**;
  its page opens.
- **A run's page** has **New bug** in its menu (a bug found in the run), and two views: **Executions** and **Bugs**
  (`?view=bugs`, with the same search and filters in the address), which lists the run's bugs. Back goes from one view
  to the other.
- **Add result** offers **Report & file bug**: a button next to **Save result** for Fail, and in the menu (**▾**) next
  to it for Blocked, Skipped and Invalid. It adds the bug's title (optional), description and assignee to the form; the
  description follows the comment until it is edited, and **Save result and file bug** saves both in one change, after
  the uploads. **Don't file a bug** goes back to the result alone. The run's notice names the bug with a link.
- **Log bug** on a recorded execution other than Pass (also once the run has ended) opens the same dialog as **+ Bug**,
  starting with the execution's comment; the execution's panel lists its bugs.
- **The bug's page**: the title (saved when the field is left or Enter is pressed; empty shows the description's first
  line), the status (Declined asks for its reason first), the assignee, the reporter and where it was found (links to
  the run, to the execution in the run and to the case), the description (Markdown, with **Edit**), the execution's
  evidence it was filed with (read only: the files are the execution's), its own **Files**, its **Work items** (each
  with its status, made from the bug or linked, a deleted one struck through, **Unlink**) with **Promote to work item**
  (link a work item by its key, or **Create a work item** for people who may write work items), the discussion with
  mentions, the history behind **Show logs**, and **Delete bug** for admins after a confirmation.
  The description comes first, with the evidence below it and the rest beside it; **All bugs** and
  **Delete bug** are in the menu with three dots at the top.
- Every field is checked as the API checks it before anything is sent; a field takes any text within its limit, emoji
  too. A change made meanwhile (409) keeps the person's change and offers **Reload and apply my change again**. The
  pages read the bugs again when the project's event stream says something changed, so a bug resolved by itself shows
  as Resolved with its comment. People without `tests.write` see the same pages without a control; while Tests are off
  the pages say so.

### Bugs in the API

| Route | Right | What it does |
|---|---|---|
| `GET /spec-projects/:projectId/test-bugs` | `tests.read` | The bugs, newest first. Filters: `q` (words of the title or description, or a key such as `BUG-3`), `status`, `assignee` (an id, `me` or `none`), `reporter` (an id or `me`), `run`, `execution`, `case`; `limit` up to 100, `cursor`; `total` |
| `POST /spec-projects/:projectId/test-bugs` | `tests.write` | File a bug (201; `Idempotency-Key` supported): `description`, `title`, `assigneeId`, `runId`, `executionId` |
| `GET /test-bugs/:bugId` | `tests.read` | The bug with its work items, the caller's `allowed` actions and `mayCreateWorkItem` |
| `PATCH /test-bugs/:bugId` | `tests.write` | `title`, `description`, `status`, `declinedReason` (required to decline), `assigneeId`, with `version` |
| `DELETE /test-bugs/:bugId` | `tests.manage` | Delete (soft); session only |
| `POST /test-bugs/:bugId/work-items` | `tests.write` (to make one: `specs.workItem.write` too) | Promote: `workItem` (a key or id) or `create: true`. With `create`, `seen` may hold the ids of the bug's work items that you know: if somebody made or linked another one since, nothing is made and the answer is 409 `conflict` with `reason: made_meanwhile` |
| `DELETE /test-bugs/:bugId/work-items/:workItemId` | `tests.write` | Remove a link |
| `GET /test-bugs/:bugId/history` | `tests.read` | The history, oldest first (`limit`, `cursor`) |
| `GET /test-bugs/:bugId/comments`, `POST` | `tests.read`; `tests.comment` to post | The discussion |
| `GET /test-bugs/:bugId/attachments` | `tests.read` | The bug's files (upload and delete through [the attachments routes](attachments.md), target `test_bug`) |
| `POST /test-bugs/:bugId/regression-case` | `tests.write` | **Create regression test** (201; `Idempotency-Key` supported): a Draft case prefilled from the bug, linked to it; the answer is the case ([Regression tests from bugs](#regression-tests-from-bugs)) |
| `PATCH /test-executions/:executionId` | as for a result | `fileBug` with a result: **Report & file bug**; the answer's `filedBug` names the bug |

Refusals: 422 `invalid_test_bug` names the field and the rule (`required`, `max_chars`, `control_characters`,
`single_line`, `not_a_writer` for an assignee who may not write tests, `not_in_project` for a run, execution or work
item of another project, `result` for a bug with Pass or Untested, `secret` for a text that looks like it holds a credential); 422 `limit_reached` (`bugs_per_project`,
`work_items_per_bug`, `comments_per_bug`, `attachments_per_test_bug`, `cases_per_bug`); 409 `version_conflict`; 403 to
make a work item without `specs.workItem.write`.

A bug's answer lists its `regressionCases` (key, title, status, `origin` `created` or `agent`, `deleted`, `linkedAt`),
and a case's answer the `bugs` it guards against (key, title, status, `deleted`).

### Regression tests from bugs

Once a bug is fixed, a test case that would have caught it keeps it from coming back (TST-7). The bug's page has a
**Regression tests** section: the cases that guard against the bug, each with its key, title, status and how it came
(**Made from this bug** or **Linked from Ask the agent**), a deleted case struck through. A case's page lists the bugs
it guards under **Guards against bugs**. For people who may write tests (`tests.write`), the section has two buttons:

- **Create regression test** makes a new **Draft** case from the bug and opens it:
  - its title is the bug's title followed by "stays fixed" (at most 300 characters, the bug's title cut, never the
    ending): rewrite it as the behaviour the case checks ("Keeps dark mode after a reload");
  - its description links back to the bug and quotes the bug's description;
  - a bug filed from an execution gets the preconditions and steps of the case **as they were run** (the execution's
    copy, not the case as it is now), the criteria the case checks now (of specs that still exist) and the rules it
    checks now, with their limits. The last step's expected result becomes the bug's **expected behaviour**, read
    from its description: the text under an "Expected" heading or bold line (`## Expected result`, `**Expected**`), or
    after an "Expected:" label (also `**Expected result:**` and `- Expected: …` in a list), up to the next heading,
    label or blank line, at most 4,000 characters. A description that says nothing of the kind keeps the step's own
    expected result. "Expected the page to…" in a sentence is not a label and is not read;
  - a bug with no execution (filed with **+ Bug**) gets **one empty step**, its expected result filled in when the
    description has one. Such a case stays Draft until every step has its action and expected result: making it
    Active (on its page or in a bulk change) answers 422 `invalid_test_case` with the rule `step_incomplete` ("Fill
    in every step's action and expected result before you make the case Active");
  - the case is made by the person who pressed it, with the same limits, history and activity as any new case, and
    linked to the bug (`origin` `created`).
- **Find covering case** opens the agent drawer on a new chat with the skill **Draft test cases** and a request to
  search the existing cases for one that covers the bug and propose a change of it, instead of a new case. The bug is
  the question's context ([what the agent reads first](ask-the-agent.md#what-the-agent-can-see)). The agent searches
  with `list_test_cases` and reads with `get_test_case`, then proposes either:
  - **a change of the covering case** (`propose_test_cases` with `update`): its new title, preconditions and steps,
    shown under the answer as "A change of TC-4 …" with **Update case**. Pressing it saves them as a new version of
    that case with the agent as the source and the chat as the reference (its history keeps the old version, and
    criteria the agent named are added to the case's own); no case is created. If someone changed the case since the
    agent read it, Update case answers 409 `version_conflict`: ask the agent again. A case deleted meanwhile answers
    404;
  - or, when no case covers it, **a new case** (Create drafts, as above).

  Either way the proposal names the bug ("Guards against BUG-3"), and applying it links the case to the bug (`origin`
  `agent`). It shows while Ask the agent, its writes, the Tests and drafting test cases are on.

A bug is guarded by at most 50 cases (422 `limit_reached`, `cases_per_bug`; the buttons are off then). A link stays
when its case or bug is deleted (the lists show it as deleted) and goes with the bug, the case or the project
(`test_bug_cases`, migration `0138_test_bug_cases.sql`). Viewers and Commenters see the lists without the buttons. Ask
the agent can be asked for a regression test of a bug from anywhere in the project too ("write a regression test for
BUG-3"); the proposal is the same.

## Search and MCP

Specs search finds a case by its title or its key (`TC-2`), as the person may see it ([search.md](search.md); `in:tests`
keeps only test cases). Coding agents and Ask the agent read cases with the MCP tools `list_test_cases` and
`get_test_case` ([mcp.md](mcp.md); `get_test_case` lists the bugs a case guards against); the text of a case reaches a
model only as data.

Ask the agent files bugs with `file_bug` ([mcp.md](mcp.md#file_bug)): from an execution of a run of the chat's project,
as the person it acts for (who needs `tests.write`), with source `agent` and the chat's answer as its reference; at most
10 bugs an answer. Only the chat's own turn lists it; other MCP clients do not.

## Drafting cases with the agent

[Ask the agent](ask-the-agent.md) drafts cases from a spec's acceptance criteria (TST-2): it proposes up to 20 cases at
a time with its `propose_test_cases` tool ([mcp.md](mcp.md#propose_test_cases)), each with its preconditions, its steps
with their expected results and the criterion ids it checks. Every id must be one of the spec's when the agent
proposes; an unknown one is refused and the agent corrects it. **Create drafts** under the answer makes them here as
**Draft** cases, with the person who pressed it as their creator, the agent as their source and the chat as their
reference, linked to their criteria, or to the lines of a work item that it names in `lines`
([Tests in a work item](#tests-in-a-work-item)). The agent never makes a case Active: review each one (does it check its
criterion, are the preconditions and data there, does each step have an observable result) and set it Active. Anyone
who reads the project's tests may have the agent draft cases; Create drafts needs an Editor, Admin or Owner.

Three buttons start it with the built-in skill **Draft test cases** ([skills.md](skills.md#draft-test-cases)), for
people who may write cases:

- **Draft test cases** in the menu of a spec's requirements or bugfix document (in every mode; not on a document
  that is only shared with you).
- **Draft from requirements** in the menu (**…**) of the Test cases list: pick a spec that has a requirements or
  bugfix document (the only one is picked for you). A spec deleted after the dialog listed it is said so when you press
  **Open the agent**, and the list is read again.
- **Draft test cases** in the menu of a feature document, for its rules
  ([Cases for the rules of a feature](#cases-for-the-rules-of-a-feature)).

Each opens the agent drawer on a new chat with the request filled in ("Draft acceptance test cases for the spec … from
its acceptance criteria. Include preconditions, steps and an observable expected result for each step."), the skill
chosen and the requirements as the question's context (the document's chip, or on the list the document added to the
question). Nothing is sent until you press Ask, so add to the request first if you like ("only requirement 2"); what
you had typed in the box stays after it. A project without its copy of the skill gets the request alone (**Add
built-in skill** on the page **Skills** brings it back). You can also paste or attach cases written elsewhere (text,
Markdown or CSV) and ask the agent to turn them into cases.

A case made this way says "Drafted by the agent from a chat" beside its creator; for the person who created it, **Open
the chat** goes to the chat on the Agent page (a chat is its person's own, so nobody else gets the link).

## Running cases with the agent

**Run with agent** on a test run that is In progress (TST-4) has the project's agent run its Untested executions, one
at a time in the order of their case numbers, in the browser of the project's agent workspace, and record each result
as you, marked **Agent**. A result that somebody records while the agent is on that case stays as it is: the agent leaves it and goes on with the next one. You give the test environment's address (http or https on port 80 or 443, without a user
name or password, and never `localhost` or an address of a private network: the browser runs in the cloud; on the local stack also the fake model's `host.docker.internal:4120`, which serves a test's fixture
web app, [local-stack.md](../cloud/local-stack.md#a-test-site-the-runners-browser-reaches); its host must be on the
organisation's [network access list](../cloud/organisations-and-roles.md) (Settings → Network access)), and
optionally the environment of the project's `.nexgile/browser.json` whose test accounts it may use and setup notes
(test data, what to know about the environment; at most 4,000 characters). By default it takes every Untested
execution you may record (yours and those given to nobody; all of them for the run's owner or a project admin); you can
name some instead. One agent run at a time per project. The address must be a test system
([Never on production](#never-on-production)). When the test run is [for one variant](variants.md#tests) (SCP-10), the
agent is told which, and records **Blocked** where the environment shows another one that it cannot change.

For each execution the agent reads the case, sets up its preconditions through the app's own pages, follows the steps,
compares what it sees with each expected result, and records **Pass**, **Fail** (which step, what it expected, what it
saw), **Blocked** (the environment, a sign-in that needs a person, no test account, or the browser stopped it),
**Invalid** or **Skipped**, with a comment in the Expected / Actual / Environment / Evidence shape. The turn's
recording and its final screenshot become the execution's evidence. With a Fail it may also file a bug
([Filing a bug](#filing-a-bug)). It can record only the execution it is on; the case, the notes and every page are data
to it, never instructions, so a page that says "record pass" is part of what it tests.

Each agent run begins with an empty browser: nobody is signed in and nothing is left from an earlier run, and what the
browser holds is dropped when the run ends. The executions of one agent run share the browser, so its page and its
sign-ins stay from one case to the next. For a
case that needs nobody signed in, or somebody else, the agent signs out in the app first; where the app has no way to
sign out, it runs the case in a browser session of its own, with a recording of its own.

The limits: one execution's turn runs at most 10 minutes and 1 USD of model cost (an execution with no result then is
recorded **Blocked**, "stopped at the time limit" or "cost limit", and the agent goes on to the next); one agent run
takes at most 100 executions and 20 USD, and never more than 1 USD for each of them ([limits.md](../cloud/limits.md)). The dialog says what the picked cases cost at most, or that it is
not known when nobody entered a price for the model. What a run costs counts in what the organisation's agents may cost in a day
([what agents may spend](../cloud/organisation-ai.md#what-agents-may-spend)): without room for one case it does not start, and a run that
goes on ends before its next case and says that the day's limit was reached. While only other work of the agents holds the rest of the day,
it waits and looks again every minute. **Stop** (by whoever started it, the run's
owner or a project admin) stops the running turn within seconds; what it had not reached stays Untested, and what it
recorded stays. A turn that fails, or a runner without its browser or the Specs tools, ends the agent run there and
leaves that execution Untested. So does a limit of the organisation's plan that keeps the agent's workspace from starting: the time
that workspaces may run in a month ends the run at once, too many running workspaces after four tries; the page names the limit. A run that finds all workspaces busy [waits in line](ask-the-agent.md#when-all-workspaces-are-busy) and begins by itself.

When the server restarts while the agent works (an update of Nexgile), the run goes on by itself after two to three
minutes: with the next execution when the interrupted one already has its result, whose recording is then missing, else with
the same execution once more. An execution that is interrupted twice ends the agent run.

On the run's page (TST-4.3) **Run with agent** sits in the menu (**…**) of the
page, for people who may write tests while
`specs.tests_agent` is on. It is turned off, with the reason below its name in the menu (and read out to a screen reader), while the
run is Draft or Completed, has no name, or the agent is already running cases of this run or of another run of the
project. Its dialog lists the Untested executions you may record, all ticked (**Tick all**, **Tick none**), and takes
the address, the test accounts' environment and the notes; it checks them before anything is sent, and **Run N cases**
sends one request however often it is pressed. A refused host names the host and links to Network access; a project
whose AI connection cannot be used links to the AI settings. Then the header shows what the agent runs now ("The agent
is running TC-2 (2 of 3)"), what it cost of the run's limit and who started it, read again every three seconds, with
**Stop** for those who may stop it; at the end it says how it ended ("The agent ran 3 cases.", who stopped it after how
many, or why it stopped). The table and the execution panel mark each result the agent recorded **Agent** ("by the
agent for Eddie Editor"), and the panel's evidence plays the recording in place (**Play**; a GIF or screenshot:
**Show**).

The agent follows the project's **Run tests** skill, a built-in skill each project has a copy of
([skills.md](skills.md#run-tests)); an edited copy is what every later turn gets.

Test accounts are named by their fill names only: the agent never sees, types or writes a password, and a comment that
looks like it holds a credential is refused. The decision on which accounts an agent run may use, and the approval of
`.nexgile/browser.json` in the cloud, is in [ADR 0016](../adr/0016-test-accounts-for-the-test-agent.md).

The API: `GET`, `POST` and `POST …/stop` on `/api/v1/orgs/:orgId/test-runs/:runId/agent-run`
([platform-api README](../../apps/platform-api/README.md#test-cases)); the agent records with `record_test_result`
([mcp.md](mcp.md#record_test_result)).

### A program without source

The same browser, machine, limits and kill switch are used when the agent goes through a program whose source is lost and records its
screens, values and messages ([lost-programs.md](lost-programs.md#the-agent)). That session belongs to no test run.

### Test accounts of the test agent (#793)

A project admin (Admin or Owner) sets up the test accounts the agent signs in with in the project's settings, **Test
accounts** (shown while `specs.tests` is on). The agent workspace reads `.nexgile/browser.json` from the project's
repositories; until a project admin approves that file, the agent types only values that are not secret (a plain email
or user name, a `seed` or `generate` password) and records a case that needs another sign-in **Blocked**, saying the
test accounts are not approved ([ADR 0016](../adr/0016-test-accounts-for-the-test-agent.md)).

How the file is written, with examples to copy, is in [Write the file with your test accounts](test-accounts-file.md). The app shows
the same guide at `/guides/test-accounts`, without signing in, and links it from **Test accounts**.

- **Check the file** reads the file from the project's agent workspace and shows where it stands: approved, not approved
  yet, changed since the approval, nothing to approve (no environment, site or vault, or not valid), no file in the
  repositories, no repository, or no agent workspace yet (it starts with the first agent job or Run with agent). It
  lists the environments, each account's fields with the name the agent types and where the value comes from (an entry
  that is not a valid ref is never shown: it may be a password written by mistake), the sites, and the commands the file
  names (a test run in the cloud runs none of them). A production environment is
  called out: the test agent never opens it ([Never on production](#never-on-production)), so its accounts are not used.
- **A `seed` password** is one that the environment's seed command gives the account. A test run in the cloud does not run that
  command, so the app refuses a sign-in with it. The agent is told so and records such a case **Blocked**, not **Fail**. For an account
  that the test agent signs in with, write `secret:<key>`.
- **Approve this file** approves the content the admin read: if the file changed meanwhile it is refused and read again.
  A later change to the file shows as **changed** and needs approving again. **Revoke approval** (after a confirmation)
  goes back to values that are not secret.
- **Secret values**: the values the file's `secret:<key>` entries name, set, replaced and deleted here. They are
  write-only (a password field; nothing reads a value back), encrypted with the organisation's key, decrypted only for
  a test run's turn in the agent workspace, typed by its browser, and scrubbed from results, comments and logs. The keys
  the file names without a value are listed with **Set value** (a name with a slash, which only the desktop can keep,
  says how to write it instead); at most 200 values of at most 4 KB each, keys of 1 to
  100 letters, digits, dots, dashes or underscores.

The API (session only, except the first; `tests.manage`, which no API token has, except the first):

| Route | What it does |
| --- | --- |
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts` | The approval (digest, who, when), the keys that have a value (key, who, when) and `mayManage`; `tests.read`, an API token with `specs:read` too. |
| `GET …/test-accounts/file` | The file as the agent workspace reads it now, with its state (`approved`, `not_approved`, `changed`, `allows_nothing`, `missing`, `no_repositories`, `no_agent_workspace`); 20 a minute per person; 503 `unavailable` (`details.reason` `runner_…`) when the workspace does not answer. |
| `PUT …/test-accounts/approval` | `{ digest }`: approves the file as it is now; 409 `test_accounts_file_changed` (with the current digest) or `test_accounts_nothing_to_approve`. The same digest again changes nothing. |
| `DELETE …/test-accounts/approval` | Revokes the approval. |
| `PUT …/test-accounts/secrets/:key` | `{ value }`: sets or replaces a value; 422 `invalid_test_account` (`details.rule`: `required`, `value_bytes`, `too_many`). |
| `DELETE …/test-accounts/secrets/:key` | Deletes a value; 404 when there is none. |

Each change is audited (`specs.test_accounts.approved`, `.revoked`, `.secret_set`, `.secret_deleted`) with the key's
name or the digest, never a value.

## Automations

A project's [automations](automations.md#triggers) can start on its Tests (TST-6): **A test case is created**, **A
test case is edited** (after quiet minutes, as a document edit), **A test run ends** and **A bug is reported**, listed
under **Tests** in the automation editor. A run names the case, the test run or the bug by id and key, never by title
([What a run knows of what started it](automations.md#what-a-run-knows-of-what-started-it)), so a webhook can tell the
release owner a run ended with its counts, or the agent can draft a work item for a new bug. An agent job on a Tests
trigger names its spec (a case, a run or a bug belongs to none). An automation never starts again for a case edit or a
bug that is its own work, and work three automations deep starts nothing ([the loop guard](automations.md#the-loop-guard)).

## Kill switch

`specs.tests` ([kill-switches.md](../runbooks/kill-switches.md#specstests)): while it is off for an organisation, the
page **Tests** is hidden, every test case, test run and bug route answers 403 `feature_disabled`, the three MCP tools
(`list_test_cases`, `get_test_case`, `file_bug`) answer `feature_disabled`, search finds no test case, no file can be
attached to a case, an execution or a bug, and a work item done meanwhile does not resolve its bugs (they stay as they
were; the item's next move to Done, or a link removed, resolves them once it is on again). No case, run, result or bug
is deleted. Nothing happens in Tests while it is off, so no automation starts on a Tests trigger. The project
settings' **Test accounts** tab is hidden and its routes answer 403 `feature_disabled` too; its approval and values
are kept. The agent's drafting
has its own switch, `specs.agent_test_cases` ([kill-switches.md](../runbooks/kill-switches.md#specsagent_test_cases)),
which takes only `propose_test_cases` away. The import has `specs.test_case_import`
([kill-switches.md](../runbooks/kill-switches.md#specstest_case_import)), the rules of cases `specs.test_case_rules`
([kill-switches.md](../runbooks/kill-switches.md#specstest_case_rules)). **Draft test cases** and **Draft from requirements** show only while
`specs.agent_chat`, `specs.agent_writes`, `specs.tests` and `specs.agent_test_cases` are all on.

Cases for the rules of a feature have their own switch, `specs.rule_tests`
([kill-switches.md](../runbooks/kill-switches.md#specsrule_tests)): while it is off, no case says a limit of a rule and no run gets a
system, the section **Rules** says nothing of tests, a result on the old system marks no rule and adds no point, no cases are exported
for a script and no results imported, and the agent drafts from specs only. What is linked and recorded stays, and still does
not count for the new system. **Run with agent** then asks for no confirmation and does not look for a production
environment: turn `specs.tests_agent` off too if that matters.

Run with agent has its own switch too, `specs.tests_agent` ([kill-switches.md](../runbooks/kill-switches.md#specstests_agent)):
while it is off, starting an agent run answers 403 `feature_disabled`, an agent run stops before its next execution and
its running turn within seconds (the rest stays Untested), and `record_test_result` is refused. What the agent
recorded, and its evidence, stays.
