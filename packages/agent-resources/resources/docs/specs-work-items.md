# Work items in Specs

This page is for Nexgile Specs. It says how a spec's tasks become work items, how to plan them on the table, board and
roadmap, how pull requests move them, and how to hand one to an agent with **Run in cloud**.

**Screens on this page:** the project's **Work items** tab with its **Board** and **Roadmap**, a work item's page, **My
work** on the Specs home, and the project's **Pull requests** settings.

## What a work item is

A work item is one piece of work in a project: a task of a spec's `tasks.md`, or an item of the project's backlog that
belongs to no spec. Each has a key made of the project's key and a number, such as `NEX-12`; numbers are never used
twice. Once a project has its first item, its key can no longer change.

An item has a title, a status, a priority, a type, an assignee, a parent, a phase, start and due dates, labels, a
description (Purpose, Acceptance, Out of scope), the requirements it meets, the items it waits for, and links to pull
requests and cloud threads. Every change is in its **History**, with who made it and from where (a person, an agent,
an automation, an MCP client, `tasks.md` or GitHub).

| Status | Means |
|---|---|
| Backlog | Not ready to start. |
| Ready | Can be started. |
| Blocked | Cannot go on; the item says why and who set it. |
| In progress, In review, Done | As they say. |
| Canceled | Will not be done. Its task line leaves `tasks.md` so agents never run it; **Restore item** puts it back. |

Agents and other programs may set In progress, In review and Blocked. They set Done only when a linked pull request is
merged. Canceled, Backlog and Ready are for people.

## From tasks to items

- Approving the tasks phase ([Approvals](./specs-approvals.md)) makes an item for every task line.
- In a Quick spec, or for lines added later, an Editor or above selects **Create work items** in the bar above
  `tasks.md` ("3 new task lines"). Making items again never makes one twice.
- Each task line then carries its key (`_Item: NEX-12_`) and a chip with the item's status and assignee. The chip
  opens the item.

Items and `tasks.md` stay in step both ways, within moments:

- The title, parent, requirements and dependencies of an item with a task line follow the line, so the item page shows
  "Set by task 2.1 in tasks.md" there.
- Ticking a task's checkbox sets the item's status, and changing the status rewrites the checkbox: `[ ]` is Backlog,
  Ready or Blocked, `[-]` is In progress or In review, `[x]` is Done.
- Deleting a task line leaves its item without a line; the item page offers **Cancel item** or **Put back in
  tasks.md**. Canceling an item with open sub-tasks asks first and offers **Cancel it and its sub-tasks**.
- An item added on the item page for a spec gets a new task line at the end of the plan.

## The table, board and roadmap

The project's **Work items** tab is a table. **Board** and **Roadmap** next to its heading show the same items with the
same filters. The page's address holds the view and its filters, so a copied link shows the same items to anyone who
may see them.

- **Table**: filter by status, priority, type, assignee, phase, labels, due date, blocked or words of the title
  (**Clear filters** removes them all), sort by a column's header, **Group by** a field, and choose **Columns**. Editors
  and above change status, priority, type, assignee, phase, labels and dates right in the row. Tick rows to change up
  to 200 items at once; either all change or none.
- **Board**: cards in columns by status (or priority, type, assignee or phase), with optional **Swimlanes**. Drag a
  card, or use **Move to…** on it, to change its column and place for everyone.
- **Roadmap**: bars from each item's start to its due date, in lanes by phase, assignee or spec, with lines to the items
  that wait. Drag a bar or its edges to change its dates; **Unscheduled** lists items without dates, and
  **Schedule…** gives one its dates. Editors and above manage the project's phases with **Phases…**.
- Saved views: **Save view as…** keeps the filters, sort, columns and layout under a name, for you, or for every
  member with **Share with every member**. The **View** list has the built-in views (All items, My items, Blocked,
  Board, Roadmap), yours and the shared ones.
- **My work** on the Specs home lists the items assigned to you in every project you can see.

Other people's changes appear within a couple of seconds. If someone changed an item first, the row or card shows their
change and yours is not saved. Every view works with the keyboard alone: Tab, the arrow keys, Enter, and **Move to…**
on the board.

## Pull requests

A pull request on a repository connected to the project links itself to an item when it names the item's key:

| Where | How | Example |
|---|---|---|
| Title | upper case | `NEX-12 Lock the account after 5 failed sign-ins` |
| Description | upper case, outside code blocks | `Fixes NEX-12 and NEX-14.` |
| Branch name | any case | `nex-12-lockout`, `feature/NEX-12` |

You can also link one with **Link a pull request** on the item page, and remove a link with **Unlink**. The item page
shows each pull request's state, checks and review.

With **Move items with their pull requests** on (the default), a draft pull request moves the item to In progress, an
open one to In review, and, with **Done when merged** on, merging every linked pull request makes it Done. Done,
Blocked and Canceled items do not move. **Comment on pull requests** (off by default) writes one comment on each linked
pull request listing its items; it sends their keys and titles to GitHub. These switches are in the project's
settings under **Pull requests**, with **Re-scan** for a repository whose changes did not arrive.

## Run in cloud

**Run in cloud** on an item's page hands the item to an agent in a thread of one of your cloud workspaces
([Getting started with Nexgile Cloud](./cloud-getting-started.md)).

1. Choose the repository, the workspace (a stopped one starts for the run), the mode (**Code** changes files, runs
   commands and commits; **Read only** reads the code and answers) and, if you like, a budget in USD.
2. The run starts **Queued**. The item moves to In progress, then to In review with its pull request linked; a person
   merges the pull request to make it Done.
3. The item's **Cloud run** panel shows the run's status, **Open thread** and **Stop**. While a run is going, the button
   reads **View run**.

If the item is assigned to someone else, the dialog offers **Take over and run**. If it waits for items that are not
done, it lists them and offers **Start anyway**.

## When something goes wrong

| You see | What to do |
|---|---|
| **Create work items** is missing | The spec has no task lines without an item, or your role cannot edit items. |
| Your change was not saved | Select **Try again**. If it keeps failing, check your connection. |
| Live updates paused | The connection dropped; the page reads the items again once it is back. |
| "Set by task 2.1 in tasks.md" | Change that field on the task line in `tasks.md`, not on the item. |
| A pull request did not link | Check that the key is in upper case in the title or description, and that its repository is connected to the project. Then use **Re-scan** or **Link a pull request**. |
| An item did not move with its pull request | Check **Move items with their pull requests**, and that the item is not Done, Blocked or Canceled. |
| "Not reachable since" a date | GitHub no longer returns the pull request. An organisation admin checks the GitHub App ([Repositories](./cloud-repositories.md)). |
| **Run in cloud** says **Connect a repository** | Connect one to the project first, in its settings under Repositories. |
| "None of your workspaces holds" the repository | Select **Create a workspace**, or add the repository to a workspace you own or edit. |
| The cloud run says **Needs you** | Answer the question or approval in the thread: **Open thread**. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)).
