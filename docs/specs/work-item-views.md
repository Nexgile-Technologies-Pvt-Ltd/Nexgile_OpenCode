# Work item views

How a spec project's [work items](work-items.md) are seen and planned: a list by phase, a table, a board and a roadmap of one
project, "My work" across every project you can see, saved views, phases, editing many items at once and moving cards. For
support and for the web app's help link. The service and its API are the "Work item views" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#work-item-views) (SPC-11).

**Status.** In place: the service and its routes, saved views, the list [By phase](#by-phase), the table (and its CSV export), the board, the roadmap, phases, "My work", live
updates and keyboard use of every view.

## By phase

A project's **Work** opens as a list with a heading for each phase (WRK-4). It is the
first of the built-in views, so its address is the page's own (`/o/<org>/specs/<KEY>/items`); a link that only filters
(`?status=ready`) opens in the same way.

- **The headings.** The **current phase** stands first and is open: the one whose dates are today's and that has something left to
  do, or else the first with something left. The others follow in the project's order, and items without a phase come at the end. A
  heading says the last day and what is done: "Saved baskets to 16 January, 2 of 5 done". Canceled items do not count there. When the
  last day is over it says "was due on". A phase is there also when it has no items.
- **Finished phases** are folded into one grey line, "Foundation, finished on 12 December, 8 items", and several of them into one
  line together; **Show** opens them. A phase is finished when it has items that are done and none that is still open, and the day is that of
  its last change to Done.
- **Folding.** Press a heading to fold or open its phase. Your browser remembers it for the project; a saved view keeps what was
  folded when it was saved.
- **Filters.** The heading says how many items they leave out: "3 hidden by the filter", also when that is all of them. What is found
  in a finished phase is shown.
- **A row** is the item's key and title, its status, priority and person. These are text until you press them: then the choice opens
  in the same place. What is empty says so only while you are at the row. A turning circle says that an agent works on the item, and a
  chip stands there only when somebody has to look: **Blocked** (point at it for the reason), **Overdue** (the last day is over where you
  are), or **Waits for** another item.
- **Options** (above the list) groups the items by phase, person, status, requirement, priority, type or label, sorts them, and chooses the
  fields of each row; what you choose belongs to the view that you save. **Table** next to it shows the same items as the
  [table](#the-table), and **List** goes back.
- **Moving an item.** Drag its row onto another heading or onto any row below it, choose **Move to phase** in the row's menu, or press
  Alt with the up or down arrow. The page says where it went, with **Undo**. If the change cannot be saved the item goes back
  and the page says why. With another grouping the same moves change the person, the status or the requirement. On a phone a finger scrolls, so
  there you use the menu.
- **New item** stands under each phase. Enter saves what you wrote and starts the next one, so a list of titles is written without
  the mouse; each item gets the phase (or the person, the requirement) that it stands under. One that could not be saved stays there with **Try again**. When
  the filters do not show the new item, the page names it with a link.
- **Several items.** The box at the start of a row, Shift for a range, or **Choose all items of this group** in the menu of a heading;
  then the bar at the foot of the window [changes them all](#changing-many-items-at-once).
- **Keys.** The list is one stop for Tab. The arrows go from line to line and through the parts of a row; on a heading the right arrow
  opens and the left one folds, and from an item the left arrow goes to its heading. Enter opens the item (on its box too), or the field; Space chooses.
- A project **without phases** opens as a plain list and offers to make them.

The three dots at the top hold what belongs to the view (**Save this view**, **Delete view**, **Export CSV**), **Change the phases**, the check
against the code, epics, requests between projects and urgent fixes. **Board** and **Roadmap** stand in the menu of the views. Views that
were saved before open as they were: a table stays a table, with the same items in the same order.

## One query for every view

Every view shows the items one query keeps, in the order it asks for. The query is what the page's address holds, so
a link opens the same items for anyone who may see them:

| Filter | Keeps | Example |
|---|---|---|
| `status`, `priority`, `type` | any of the values given | `status=ready,in_progress` |
| `assignee` | `me`, `none` (unassigned) or people | `assignee=me,none` |
| `label` | any of the labels (case does not matter; repeat the filter for several, as a label name may hold a comma) | `label=ui&label=api` |
| `phase` | the phases, `none`, or a phase relative to today: `current`, `previous`, `next`, `past` (all past), `upcoming` (all upcoming); see [Phases](#phases) | `phase=current` |
| `specId`, `parent` | items of these specs (`none`: of no spec), or under these items (`none`: top-level items) | `parent=NEX-12` |
| `hasPullRequest` | with or without a linked pull request | `hasPullRequest=true` |
| `linked` | with a Context link of any of these kinds: `document`, `knowledge_file`, `feedback_item`, `theme` (WI-3) | `linked=document,theme` |
| `linkedTo` | with a Context link to any of these: a document, knowledge file, feedback item or theme by id, or a spec's id (a link to any of its documents) | `linkedTo=0193…` |
| `blocked` | Blocked, or, while it is not Done or Canceled itself, waiting for an item that is not | `blocked=true` |
| `reworded` | begun, or done, while a requirement of it said [something else than now](work-items.md#when-a-requirement-changes) (QAL-1); canceled items are not | `reworded=true` |
| `due` | past due and not finished, due this week (Monday to Sunday), or before or after a date | `due=overdue` |
| `dates` | items whose start or due date falls in the range (the roadmap's visible part) | `dates=2027-01-01..2027-03-31` |
| `q` | words of the title, in any order, or a key or number | `q=NEX-12` |
| `updatedSince` | changed since a time | `updatedSince=2027-01-04T00:00:00Z` |
| `labeled` | with at least one label, or none (the "No label" group) | `labeled=false` |
| `dated` | with a start or due date, or neither (the roadmap's "Unscheduled" list) | `dated=false` |
| `id` | these items (the pages read again the items another person changed; never in a link) | `id=0193…,0194…` |

Filters are combined: an item must match each one given. A filter lists at most 50 values. **Sort** by one or two of
key, title, status, priority, assignee, due date, start date, last change and the board's own order (`sort=priority,-due_date`;
a `-` sorts from last to first). Items with no value for a sort key (no assignee, no date) come last either way, and
items that tie are in key order. A table asks only for the **columns** it shows (`fields=title,status,assigneeName`).

A list comes 25 items at a time (at most 200); the next part is asked for with the cursor the previous one gave, so
nothing is skipped or shown twice while you scroll. A query the service does not accept (an unknown filter, a sort or
column that does not exist, too many values) is refused with the name of the part that is wrong.

## The table

A project's page **Work** (`/o/<org>/specs/<KEY>/items`) opens [By phase](#by-phase), and the table of its items is one
press away; **Board** and **Roadmap** beside it open the same items as a [board](#the-board) (`/items/board`) and a [roadmap](#the-roadmap)
(`/items/roadmap`), with the same filters. The address holds the view and
its filters (`?view=…&status=ready,in_progress&assignee=me&group=priority&sort=-due_date`), so a copied link, a reload or
signing in again shows the same rows. A part of a link that can no longer be read is left out and named above the table.
`assignee=me` is whoever opens the link; when nothing is assigned to them, the list says so. Choose a person by name for a link that shows the
same rows to everyone.
**Work** in the menu shows all items again, and Back brings the filters back. A filter that you choose while an item is open beside the list
stays when you close the item.

- **Filters**: status, priority, type, assignee (Me, Unassigned or people), phase, labels, due date (overdue, this week),
  blocked or waiting, requirements that changed after the work began, and words of the title or a key (the list follows while you type). **Linked** keeps items whose Context links to documents,
  knowledge files, feedback or themes, and **Linked to** keeps items linked to the specs, documents, files, feedback
  items or themes picked with the Context's picker (a spec: any of its documents; WI-3, [work-items.md](work-items.md#context)).
  "My work" has **Linked** but not **Linked to**. **Clear filters** removes them all. A filter by a phase, a person or a
  status that is gone since (from a saved view or an old link) shows it as **No longer there** until you untick it.
- **Sort**: click a column's header to sort by it, again to sort from last to first, and a third time for the list's
  own order (by key). The header says which way it sorts to screen readers too.
- **Group by** status, priority, type, assignee, phase or label: each group has a row with its count; click it to fold
  or open the group. A folded group reads nothing until it is opened.
- **Columns**: key, title, status, priority, type, assignee, phase, labels, start, due, spec, pull requests and last
  change; choose them in **Columns** and drag (or focus and use the arrow keys on) a header's edge to change its width.
  Key and title are always shown.
- The table reads 200 rows at a time and the next 200 when you scroll near the end, so a project of 5,000 items opens at
  once and every row can be reached. It scrolls inside its own frame, so on a phone the page itself never scrolls
  sideways.
- **Editing in place** (Editors, Admins, Owners): status, priority, type, assignee, phase, labels and dates change right
  in the row. Blocked asks for the reason first; Canceled is changed on the item's own page. A change shows at once; if
  someone else changed the item first, the row shows their change and says so. If the change could not be saved (no
  answer within 10 seconds, the service unavailable, no connection), the row goes back as it was and **Your change was
  not saved** offers **Try again**.
- **Selecting rows**: tick a row's box, then Shift and tick another to select every row between them; the header's box
  selects every row read. A row someone else edits stays selected. With rows selected, the bar at the foot of the window
  changes them all at once (see "Changing many items at once").
- **Live updates**: other people's changes appear within a couple of seconds, in their place (a row that no longer
  matches the filters leaves; one that now does comes in). When the connection drops, the page says **Live updates
  paused** and reads the rows again once it is back. A browser tab that you do not look at gets no live updates; when you
  come back to it, it reads what changed meanwhile.

Viewers and Commenters see the same table without the edit controls and checkboxes.

An item opens [beside the table](work-items.md#the-page-work); so it does on the
board, on the roadmap and in My work.

### Export CSV

**Export CSV** next to the heading saves the table as it is now as a file (`<KEY>-work-items-<date>.csv`): the items
its filters keep (what is overdue, due this week or in the current phase is so in your time zone), in its sort, with the columns it shows in their
order. Everyone who can see the project can export it, Viewers too.

- The first row holds the columns' names as the table shows them. Values are the table's words: a status, priority or
  type by its name (a status of the project's own, such as "QA", by the name it was given), the assignee's name ("Former member" for someone who left), a phase's or spec's name, labels and
  pull requests (`owner/repo#12`) separated by commas, dates as `2027-03-14`, and the last change as a UTC time
  (`2027-03-14T09:30:00.000Z`). A cell is empty where the item has no value. Group rows are not in the file: it is the
  flat list in the view's sort.
- The file is UTF-8 with a byte order mark, so a spreadsheet shows other scripts and emoji as they are, with one line per
  item ending in CRLF. A value that starts with `=`, `+`, `-` or `@` (or a tab or carriage return) begins with `'`, so a
  spreadsheet shows it as text and never runs it as a formula; quotes, commas and line breaks are quoted.
- [The columns stand apart](#a-table-in-your-spreadsheet) in the spreadsheet of your country.
- A file holds at most 10,000 items. A view with more is not exported: the page says how many items it has and asks you
  to narrow the filters (nothing is cut). Ten exports a minute per person; each one is in the organisation's audit log
  (`specs.work_items.exported`: how many rows, which columns and which filters were set, never their values).
- While the file is made the button says **Exporting…**; if it fails, the page says so with **Try again**.

### A table in your spreadsheet

This is the same for every table that Specs saves as a CSV file: work items, change requests, urgent fixes, demands, places,
parity plans, test runs, controls and releases of a programme. Studio does the same with the list of agents, the reports of
tests and the numbers of all Runtimes, the settings of an organisation with its audit log and its usage, and the [Console](../agents/console.md#a-file-in-your-spreadsheet) too.

Excel expects between two cells the character that the region of the computer has for lists: a comma in the United States or
the United Kingdom, a semicolon in Germany, France, Switzerland and wherever else a number is written 1,5. A file with the
other one opens in one single column. A page cannot see that setting, so it goes by the first language of your browser:
German, French, Spanish, Italian, Dutch, Portuguese or Russian gives semicolons, and numbers such as `4,5`. In Swiss German the
numbers stay `4.5`.

A time is written `2027-01-01 11:17:12`, so that the spreadsheet takes it for a time and can filter and group it, by the clock of your
computer, and the head of the column says which one that is: `Updated (Europe/Berlin)`. Change requests and urgent fixes are by UTC, as the
quarters of their file are, and their heads say that. A program that asks for such a table names the clock with `timeZone` (for work items with `tz`);
without it, a time stays `2027-01-01T10:17:12.721Z`, except in the list of agents of Studio, which is then by UTC.

A name that looks like a number or a day has a `'` before it: a control `5.10` would be the number 5.1 in a spreadsheet, a release `2.0`
the number 2, and a work item `MAR-1` the first of March. Excel and LibreOffice change such a name when they open the file, and say nothing.

**Everything is in one column?** Then your browser speaks another language than your Excel. In Excel, open an empty workbook, press
**Data**, **From Text/CSV**, and choose the file: it finds the columns by itself.

A program that reads the file through the API always gets commas and `4.5`, unless it asks for `?separator=semicolon`, or for
`semicolon_point`, which keeps the point in numbers.

**A text that a spreadsheet would change begins with `'`.** That is a text that begins with `=`, `+`, `-` or `@`, which would run as a
formula, and in a file with semicolons one such as `5.1` or `1.2.0`: there a control 5.1 would turn into the fifth of January, and a
release 1.2.0 into the first of February 2000. One thing the file cannot prevent: a spreadsheet takes the zeros in front of a number
away, so `004711` stands there as 4711. To keep them, load the file with **Data**, **From Text/CSV** and choose **Text** for that column.

## Groups

The board's columns and the table's group rows count the items the filters keep by status, priority or type (always
in the same order, empty groups too; by status, one group per status of the project's own when it has them, WI-4), or by assignee, phase, label or spec (by name, with "Unassigned", "No phase", "No
label" or no spec last). An item with two labels counts in both label groups and once in the total. At most 1,000 people, phases or
labels are counted (the ones with most items); the answer says when more had items.

## Saved views

A view keeps its filters, sort and columns, and its layout: the table's columns and widths, the field it groups by, whether it is
a list or a table, the board's swimlanes and folded columns, and the roadmap's zoom.

The **View** list has the built-in views ([By phase](#by-phase), All items, My items and Blocked in the table, Board, Roadmap), your views and the project's
shared views (with the name of the person who made each). **Save view as…** saves what the table shows under a name,
for you or (tick **Share with every member**) for everyone. A board view opens on the board and a roadmap view
on the roadmap, whichever page you pick it from. When you change the filters, sort, groups or
columns of a view you may edit, **Save changes** keeps them; **Delete view** removes it (no work item changes). A link
holding filters of its own shows those filters with the view still named, so you can save them into it.

- **Personal views** are yours alone: nobody else sees them in the list, and a link to one opens the project's
  built-in view instead and says so (it never shows the view's name or filters). Share the view first, or send the filters
  without it.
- **Shared views** are seen by everyone who can see the project. Sharing a view needs a role that can edit items
  (Editor, Admin or Owner); Viewers and Commenters save views for themselves. A shared view is changed or deleted by the
  person who made it and by the project's Admins and Owners.
- **"My work"** has views of its own, which are always personal.
- A view saved before the filters changed may no longer fit them. It still opens, with the built-in filters, and says
  "This view's filters are out of date"; saving it again with today's filters fixes it.
- When a person leaves the organisation, their personal views are deleted. Their shared views stay for the project,
  shown as made by "Former member", and the project's Admins and Owners can still change them or pass them on to
  somebody ([handover.md](handover.md)).
- Your views are part of your personal data export (`saved-views.json`).

Limits: 100 personal views per person in a project (and in "My work"), 50 shared views in a project.

## Phases

A project's phases (Discovery, Build, Launch, …) group items on the table, board and roadmap. Each has a name (unique
in the project, whatever the case), a place among the others and, if you want, start and target dates and a note: **What was said
about its time**, such as "Invoice payment: not before February", which can come from [a meeting](knowledge.md#what-a-meeting-decided).
The note stands beside the name of the phase until the phase is finished. Editors, Admins
and Owners add, rename, reorder and delete phases with **Phases…** on the roadmap, or **Change the phases** By phase; each change is saved at once and
everyone's roadmap follows. Deleting a phase moves its items to "No phase"; each of them shows the
change in its history. A project has at most 200 phases.

**Phases relative to today.** The phase filter also offers **Current phase**, **Previous phase**, **Next phase**,
**All past phases** and **All upcoming phases** (`phase=current`, `previous`, `next`, `past`, `upcoming`). They are
worked out again each time the list is read, from the phases' dates and today's date where you are, so a saved view
"Current phase" shows the next phase's items once the current one has ended, without being edited. Only phases with a
date count; a phase with one date lasts that day:

- **Current**: today is between the phase's start and target dates (both days included). Phases that overlap are all
  current; between two phases there is none, and the list is empty.
- **All past** and **All upcoming**: every phase that ended before today, or starts after it.
- **Previous** and **Next**: of those, the last past phase and the first upcoming one in the project's order of phases.
- "My work" uses each project's own phases.

**Planning with the agent** (WI-2). In Ask the agent, the built-in skill [Phase planning](skills.md#phase-planning)
gives each item without a phase the earliest phase after the items it waits for, and plans the phases too while there are
none, [Review current
phase](skills.md#review-current-phase) comments on the current phase's items that are too big, too vague or wait for
a later phase, and [Duplicate check](skills.md#duplicate-check) merges duplicates (canceled, never deleted). The
phases and cancels are a list under the agent's answer: **Apply changes** makes them as you with the same bulk edit as
the table's, all at once.

The web app sends your browser's time zone with these filters, with `due=overdue` and with `due=this_week`
(`tz=Asia/Kolkata`), so "today" changes at your midnight, as it does for the current phase and **Overdue** in the list and
the line of today on the roadmap; without `tz` the service uses UTC. A saved view keeps the relative value, never the phase
it named that day, and the time zone is not part of it. A relative value can be combined with phases named directly and with `none`.

## Changing many items at once

Select items of a project and set their status, assignee, priority, phase or due date, or add and remove labels. Either
every item changes or none does: if someone changed one of them since you loaded the list, nothing is changed and you are
told which item. More than 200 items go in groups of 200, one after the other: what was changed before a refusal stays,
the page says how many, and the others stay selected. Each item shows the change in its own history, and the project's
activity shows one entry for each group. **Undo** beside "12 items changed." takes all of it back. On a phone the bar is
one line, and **Change…** opens the rest of it. Blocked needs a reason, as for one item. In a project with statuses of
its own the status menu lists them by name ([work-items.md](work-items.md#your-projects-own-statuses)).

## Moving cards

Dragging a card to another place keeps that place for everyone, also after a reload. Dragging it to another column also
changes the column's field (its status, priority, type, assignee or phase), with the same rules as changing the item
itself: Blocked asks for a reason, and Canceled asks you to confirm and says that the item's task line leaves
`tasks.md` (restoring the item puts it back). An item whose task has open sub-tasks is not canceled alone: the board
says which sub-tasks are open and offers **Cancel it and its sub-tasks**. If someone else moved or changed the card
first, your move is not saved and the card goes back to where they put it. A card dropped on a phase that was deleted
meanwhile stays where it was. If the move could not be saved (no answer, the service unavailable), the card goes back
to its column and place and **Your change was not saved** offers **Try again**.

## The board

The board (`/o/<org>/specs/<KEY>/items/board`) shows the items as cards in columns, with the table's filters.

- **Columns by** status (the default: the seven statuses, or one column per status of the project's own, in the order
  of the categories and then the order set under **Settings → Statuses**; those of Done and Canceled folded until you
  open them), priority, type, assignee or phase. Each column's header shows its count; ▾ folds a column and ▸ opens it again.
- **Swimlanes** by assignee, spec or phase split each column into rows. A card moves between the columns of its own
  lane (a move changes one field); to change the lane's field too, change the item itself.
- A card shows its key (a link to the item), title, priority, assignee, labels, its pull request's state, why it is
  blocked, "Waits for 2 items" when it waits for items that are not done, and "Requirement changed" when it was begun with other words.
- A press anywhere on a card opens its item beside the board. A drag opens nothing.
- Each column reads 50 cards, and the next 50 when you scroll to its end (or with **Show more**).
- Drag a card to another column or between two cards (see "Moving cards"). **Move to…** on every card does the same
  without dragging: pick the column and the place (at the top, at the bottom, or after a card you choose).
- **With a finger**, on a phone, a tablet or a laptop with a touch screen, a move over a card scrolls the board. To take a card,
  rest on it for half a second, then carry it; let go at once, and it stays where it is. The bars of the roadmap, **Scope** and the messages
  of **Feedback** do the same.
- Other people's moves appear within a couple of seconds. Viewers and Commenters see the board without **Move to…** and
  cannot drag.

## The roadmap

The roadmap (`/o/<org>/specs/<KEY>/items/roadmap`) shows the items with dates as bars on a time line.

- **Zoom**: week (12 weeks shown), month (9 months) or quarter (2 years). **Earlier** and **Later** move the time shown,
  **Today** comes back to today, which is marked by a line.
- **Lanes** by phase (the default: every phase in the project's order with its band from its start to its target
  date, then "No phase"), by assignee or by spec. Bars that overlap in a lane go on rows of their own.
- A bar runs from the item's start date to its due date; an item with one date is one day long. Drag a bar to move both
  dates, or drag its left or right edge (where the pointer turns into a resize arrow; a bar too short to show the
  edges moves whole) to change one. With a finger rest on the bar first: a move at once scrolls the chart. In phase lanes, dragging a bar up or down also moves it to that phase. Click a bar
  to open the item beside the roadmap, where its dates and its phase are; so does a click on the title of an unscheduled item.
- **Dependency lines** go from an item to the items that wait for it. A line is red and dashed when the waiting item
  starts before the item it waits for is due.
- **Unscheduled** beside the chart lists the items without dates that are still to do (Done and Canceled ones only when
  the status filter asks for them). Drag one onto the chart to give it dates (five days
  from where you drop it, and the lane's phase in phase lanes), or use its **Schedule…** button. The first 50 are there at once, more
  come as you scroll the list to its end.
- Only the items whose dates fall in the time shown are read and only the bars in view are drawn, so a project with
  thousands of dated items stays smooth. The chart scrolls inside its own frame. At most 10,000 items are read, those that
  start first; when the period has more, a line under the chart says so.
- A change shows at once; if it could not be saved the bar goes back and **Your change was not saved** offers **Try
  again**.

## An item beside the view

A press on an item opens it in a sheet beside the view, with everything that its page has
([work items](work-items.md#the-page-work)). The view keeps its filters, order, groups, ticked rows and place, and the item's row, card or
bar is marked. With Ctrl or Cmd the item's own page opens in a new tab.

| View | What opens an item | Next (J) and Previous (K) |
|---|---|---|
| Table | its title | the row below or above, over the groups; the rows of a folded group are passed over |
| Board | its card. A card that is dragged opens nothing | the card below or above, then the next column |
| Roadmap | its bar, or its line in **Unscheduled**. A bar that is dragged, and Alt with an arrow, only change the dates | the next bar, then the unscheduled items |
| My work | its title. The people, phases and rights are those of the item's own project | the next line, over the projects |
| Epics | its title | the next item that the open epics show |

An item that was changed so that it no longer fits the filter or its group stays where it is, with a note, until another item is opened or the
sheet is closed.

## Keyboard use

Every change on the three views can be made without a mouse.

- **Table**: the rows are a grid with one stop for the Tab key. The arrow keys move between cells, Home and End to the
  first and last cell of the row, Ctrl+Home and Ctrl+End to the first and last row, Page Up and Page Down by a page.
  Enter (or F2) on a cell edits its value (then Enter or Escape comes back to the cell), follows its link, or folds and
  opens a group; Space ticks the row's box. While a changed value saves, its field keeps the focus (it takes no other
  change until the save ends), so the keyboard stays where it was. A column's width changes with the arrow keys on its header's edge.
- **Board**: Tab reaches each card's link and its **Move to…** button, which moves the card to any column and place
  (at the top, at the bottom, or after a card you choose); the focus stays on the card in its new column. The column
  fold buttons, **Columns by** and **Swimlanes** are reached with Tab too.
- **Roadmap**: each bar takes the focus. Alt+Left and Alt+Right move it by a day, Shift+Alt+Left and Shift+Alt+Right by
  a week (several presses are saved as one change); Enter opens the item beside the roadmap, with its dates. **Schedule…** gives an
  unscheduled item its dates.
- Colours always come with words: statuses, priorities, late dependency lines (dashed) and blocked cards are also said
  in text.

## "My work"

"My work" (**My work** on the Specs home, `/o/<org>/specs/my-work`; the API is `/api/v1/orgs/:orgId/work-items`) shows
the items assigned to you in every project you can see, in the same table. It opens on **Open items** (not Done or
Canceled); **All my items** shows the finished ones too. In the list's own order the items come project by project,
each project with a heading; sorted by another column they mix, and the key names each one's project. You can change an
item's status, priority, type, labels and dates in place (people and phases belong to each project, so assignee and
phase are changed in the project's table). An item of a project with statuses of its own shows its status by name; the
menu offers the built-in ones, and one you pick is the first status of that category there. "My work" reads its items again every minute and when you come back to the
tab. Items of a project you were removed from, or of an archived project, are not there.

## Large test data

For development and tests, `bun scripts/seed-work-items.ts --org <slug> --project <KEY> --items <n> --seed <number>`
(run from `apps/platform-api` against the local stack) makes a project of up to 20,000 items with phases, labels, dates
and dependencies, the same for the same seed. It refuses to run anywhere but development and test. On a 4-core test
machine 20,000 items take about two minutes to make, and the list answers in under 200 ms at the 95th percentile.
