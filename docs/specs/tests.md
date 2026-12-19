# Tests: test cases

A project's **test cases** (TST-1) say how its requirements are checked: what to do, step by step, and what should
happen. Each case can name the work items and the acceptance criteria it checks, so a reviewer sees which criteria have
a test and which have none. Test runs (TST-3), bugs (TST-5) and drafting by the agent (TST-2) build on these cases.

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
| Attachments | Images and files, as on work items ([attachments.md](attachments.md)) | 20 per case |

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
| `tests.write` | Editor and above | Create and change cases (and, in TST-3, runs and results) |
| `tests.manage` | Admin and Owner | Delete cases (and, in TST-3, end anyone's run) |

A person without a role on the project gets 404, as for anything else of a project they cannot see. A personal API
token or an OAuth client acts as its person, narrowed by its scopes: `specs:read` reads, `specs:write` also creates,
changes and comments; deleting needs a person signed in to the web app.

A person who leaves the project, or whose new role may no longer write test cases, stops being the default assignee of
its cases (history entry of source `system`). Someone else making a person the default assignee tells them through
their notifications (`specs.test_case.assigned`); a mention tells the person mentioned (`specs.test_case.mentioned`).

## In the web app

The **Tests** tab of a spec project (`/o/<organisation>/specs/<project>/tests`, `apps/web/src/specs/tests/`) is shown
to everyone with a role on the project while the organisation's Tests are on.

**The list** (`TestCasesPage.tsx`):

- **Search** by words of the title or a key (`TC-12`), and filter by status, default assignee (**Me**, **No one** or a
  member) and label. **Group by** status, default assignee or label; each group's heading folds it, and **Expand all**
  and **Collapse all** fold every group. A group's count is the whole filtered list's, so **Show more** never changes it.
- The filters are in the address: a copied link, Back and a reload show the same list. A filter by the work item or
  the acceptance criterion a case checks (`?workItem=NEX-12`, `?criterion=cart:2.3`, the links of the requirements
  page) shows as a chip that removes it. **Clear filters** removes them all.
- Editors and up tick cases (or **Select every case shown**) and change them at once: **Set status**, **Set default
  assignee**, **Add labels**, **Remove a label**, then **Apply**. It is all or nothing: if a ticked case was deleted
  meanwhile, nothing changes, the case is named and unticked, and **Apply** again does the rest. Admins and Owners
  also delete the ticked cases after a confirmation that says how many.
- **+ Test case** opens the create dialog: title, status, default assignee, labels, description, preconditions and at
  least one step, checked as the API checks them before anything is sent (a double click creates one case). The new
  case's key is shown with a link to it.

**A case's page** (`TestCasePage.tsx`, `/tests/cases/<n>`):

- The title (saved when you leave the field or press Enter; Escape goes back), status, default assignee and labels.
  Description, preconditions and the steps open an editor with **Save** and **Discard**; the steps editor adds, moves
  and removes steps, each with its own labelled buttons.
- **Work items** are linked by key and unlinked; **Acceptance criteria** are picked from a spec of the project and its
  criteria, each shown with its text (a criterion the spec no longer has says so). **Attachments** takes files as on
  a work item (at most 20).
- The **discussion** takes comments with mentions of the project's members; **Show logs** unfolds the history.
- Every save carries the version the page read. If someone changed the case meanwhile, the page says so, keeps your
  change, and offers **Reload and apply my change again**; any other failure keeps it with **Retry**. The page reads the
  case again by itself when someone else changes it.
- Viewers and Commenters see the same page without the controls (Commenters may comment). Admins and Owners
  **Delete** the case after a confirmation; to keep it with its history, set it to **Deprecated** instead.
- Text from a case (titles, Markdown, comments, label names) is drawn as text and elements, never as HTML.

## API

Routes under `/api/v1/orgs/:orgId` (schemas in `packages/platform-client/src/schemas/specs-tests.ts`):

| Route | Right | What it does |
|---|---|---|
| `GET /spec-projects/:projectId/test-cases` | `tests.read` | The list. Filters: `q` (words of the title, or a key such as `TC-12`), `status`, `assignee` (a person's id, `me` or `none`), `label` (a label's id), `workItem` (key or id), `criterion` (`cart:2.3`); `groupBy` `status`, `assignee`, `label` or `none` (the answer's `groups` counts the whole filtered list); `limit` up to 100, `cursor`. The answer also has `total` and the caller's `allowed` actions |
| `POST /spec-projects/:projectId/test-cases` | `tests.write` | Create a case (201; `Idempotency-Key` supported) |
| `POST /spec-projects/:projectId/test-cases/bulk` | `tests.write` (`tests.manage` to delete) | Up to 100 `ids` and one change: `status`, `defaultAssigneeId`, `labelsAdd` and `labelsRemove`, or `delete`. All or nothing: a case that is not a live case of the project answers 404 with `details.missing` and nothing changes |
| `GET /spec-projects/:projectId/test-criteria?specId=` | `tests.read` | `counts`: each criterion of the spec with how many **Active** cases check it (criteria with none are left out); `criteria`: the spec's criteria now, in the document's order, each with its text cut to 300 characters (at most 2,000; the case page's picker) |
| `GET /test-cases/:caseId/attachments` | `tests.read` | The case's ready files, oldest first. Files are added with `POST /spec-projects/:projectId/attachments` (target `test_case`, `tests.write`, 20 per case) and deleted with `DELETE /attachments/:attachmentId` (the uploader within 24 hours, else `tests.write`) |
| `GET /test-cases/:caseId` | `tests.read` | A case with its steps, labels, work items and criteria (with their text in the spec now) |
| `PATCH /test-cases/:caseId` | `tests.write` | Change fields; `version` is required (409 `version_conflict`) |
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
  criterion shows **No test** as soon as the checks have read it (a fraction of a second after the typing stops); the
  checks find the criteria, so their ids are the ones the test cases link to (`2.3`, a bugfix's `E1`).
- They follow the cases without a reload: a case made Active, deprecated, deleted or changed in bulk anywhere in the
  project updates the counts of an open page within a second (the project's event stream), and they are read again
  when the window gets the focus back.
- Everyone with a role on the project sees them (`tests.read`). A document shared with someone outside the project
  shows none, and none shows while the kill switch `specs.tests` is off. A count that cannot be read (offline, the
  server busy) is simply not shown, or keeps the last one read; the document is never held up by it.

The page reads `GET /spec-projects/:projectId/test-criteria?specId=` (above); the link and the screen reader's words
("2 active test cases check criterion 2.3") come with each count.

## Search and MCP

Specs search finds a case by its title or its key (`TC-2`), as the person may see it ([search.md](search.md); `in:tests`
keeps only test cases). Coding agents and Ask the agent read cases with the MCP tools `list_test_cases` and
`get_test_case` ([mcp.md](mcp.md)); the text of a case reaches a model only as data.

## Kill switch

`specs.tests` ([kill-switches.md](../runbooks/kill-switches.md#specstests)): while it is off for an organisation, the
Tests tab is hidden, every test case route answers 403 `feature_disabled`, the two MCP tools answer
`feature_disabled`, search finds no test case and no file can be attached to a case. No case is deleted.
