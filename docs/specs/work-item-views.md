# Work item views

How a spec project's [work items](work-items.md) are seen and planned: a table, a board and a roadmap of one project,
"My work" across every project you can see, saved views, phases, editing many items at once and moving cards. For
support and for the web app's help link. The service and its API are the "Work item views" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#work-item-views) (SPC-11).

**Status.** The service, its routes and the saved views are in place. The table, "My work" page and live updates come
with SPC-11's second milestone, the board, roadmap and keyboard use with its third; this page grows with them.

## One query for every view

Every view shows the items one query keeps, in the order it asks for. The query is what the page's address holds, so
a link opens the same items for anyone who may see them:

| Filter | Keeps | Example |
|---|---|---|
| `status`, `priority`, `type` | any of the values given | `status=ready,in_progress` |
| `assignee` | `me`, `none` (unassigned) or people | `assignee=me,none` |
| `label` | any of the labels (case does not matter; repeat the filter for several, as a label name may hold a comma) | `label=ui&label=api` |
| `phase` | the phases, or `none` | `phase=none` |
| `specId`, `parent` | items of these specs, or under these items (`none`: top-level items) | `parent=NEX-12` |
| `hasPullRequest` | with or without a linked pull request | `hasPullRequest=true` |
| `blocked` | Blocked, or waiting for an item that is not Done or Canceled | `blocked=true` |
| `due` | past due and not finished, due this week (Monday to Sunday, UTC), or before or after a date | `due=overdue` |
| `dates` | items whose start or due date falls in the range (the roadmap's visible part) | `dates=2027-01-01..2027-03-31` |
| `q` | words of the title, or a key or number | `q=NEX-12` |
| `updatedSince` | changed since a time | `updatedSince=2027-01-04T00:00:00Z` |

Filters are combined: an item must match each one given. A filter lists at most 50 values. **Sort** by one or two of
key, title, status, priority, assignee, due date, start date, last change and the board's own order (`sort=priority,-due_date`;
a `-` sorts from last to first). Items with no value for a sort key (no assignee, no date) come last either way, and
items that tie are in key order. A table asks only for the **columns** it shows (`fields=title,status,assigneeName`).

A list comes 25 items at a time (at most 200); the next part is asked for with the cursor the previous one gave, so
nothing is skipped or shown twice while you scroll. A query the service does not accept (an unknown filter, a sort or
column that does not exist, too many values) is refused with the name of the part that is wrong.

## Groups

The board's columns and the table's group rows count the items the filters keep by status, priority or type (always
in the same order, empty groups too), or by assignee, phase or label (by name, with "No one", "No phase" or "No label"
last). An item with two labels counts in both label groups and once in the total. At most 1,000 people, phases or
labels are counted (the ones with most items); the answer says when more had items.

## Saved views

A view keeps its filters, sort and columns, and its layout: the table's columns and widths, the field it groups by, the
board's swimlanes and folded columns, and the roadmap's zoom.

- **Personal views** are yours alone: nobody else sees them in the list, and a link to one opens the project's
  built-in view instead (it never shows the view's name or filters).
- **Shared views** are seen by everyone who can see the project. Sharing a view needs a role that can edit items
  (Editor, Admin or Owner); Viewers and Commenters save views for themselves. A shared view is changed or deleted by the
  person who made it and by the project's Admins and Owners.
- **"My work"** has views of its own, which are always personal.
- A view saved before the filters changed may no longer fit them. It still opens, with the built-in filters, and says
  "This view's filters are out of date"; saving it again with today's filters fixes it.
- When a person leaves the organisation, their personal views are deleted. Their shared views stay for the project,
  shown as made by "Former member", and the project's Admins and Owners can still change them.
- Your views are part of your personal data export (`saved-views.json`).

Limits: 100 personal views per person in a project (and in "My work"), 50 shared views in a project.

## Phases

A project's phases (Discovery, Build, Launch, …) group items on the table, board and roadmap. Each has a name (unique
in the project, whatever the case), a place among the others and, if you want, start and target dates. Editors, Admins
and Owners add, rename, reorder and delete phases. Deleting a phase moves its items to "No phase"; each of them shows the
change in its history. A project has at most 200 phases.

## Changing many items at once

Select up to 200 items of a project and set their status, assignee, priority, phase or due date, or add and remove
labels. Either every item changes or none does: if someone changed one of them since you loaded the list, nothing is
changed and you are told which item. Each item shows the change in its own history, and the project's activity shows
one entry for the whole edit. Blocked needs a reason, as for one item.

## Moving cards

Dragging a card to another place keeps that place for everyone, also after a reload. Dragging it to another column also
changes the column's field (its status, priority, type, assignee or phase), with the same rules as changing the item
itself: Blocked asks for a reason, and Canceled asks whether to remove the task line from `tasks.md`. If someone else
moved or changed the card first, your move is not saved and the card goes back to where they put it. A card dropped
on a phase that was deleted meanwhile stays where it was.

## "My work"

"My work" (`/api/v1/orgs/:orgId/work-items`) shows the items assigned to you in every project you can see, with the
same filters and sorts (sorted by key, the items come project by project). Items of a project you were removed from,
or of an archived project, are not there.

## Large test data

For development and tests, `bun scripts/seed-work-items.ts --org <slug> --project <KEY> --items <n> --seed <number>`
(run from `apps/platform-api` against the local stack) makes a project of up to 20,000 items with phases, labels, dates
and dependencies, the same for the same seed. It refuses to run anywhere but development and test. On a 4-core test
machine 20,000 items take about two minutes to make, and the list answers in under 200 ms at the 95th percentile.
