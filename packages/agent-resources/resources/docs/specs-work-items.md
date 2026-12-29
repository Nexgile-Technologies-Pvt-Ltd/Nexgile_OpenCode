# Work items in Specs

This page is for Nexgile Specs. It says how a spec's tasks become work items, how to plan and follow them, how pull
requests move them, how an agent builds one, and how they come into a release.

**Screens on this page:** the project's page **Work** with its views, the page of a work item, **My work**, the page
**Releases** under **All tools**, and **Statuses**, **Pull requests** and **Tickets** in the project's **Settings**.

## What a work item is

A work item is one piece of work: a task of a spec, or something of the backlog that belongs to no spec. Its key is the
project's key and a number, such as `NEX-12`.

| Status | Means |
|---|---|
| **Backlog** | Not ready to start. |
| **Ready** | Can be started. |
| **Blocked** | Cannot go on; the item says why and who set it. |
| **In progress**, **In review**, **Done** | As they say. |
| **Canceled** | Will not be done. **Restore item** brings it back. |

- **Names of your own:** the project's **Settings** > **Statuses** (Owners and Admins). Rename a status, add one, change
  their order. Each belongs to one of the seven above, and the rules follow that one.
- Agents and programs set In progress, In review and Blocked. They set Done only when a linked pull request is merged.

## Making them

- **From a plan:** when the tasks of a spec are approved, each task line becomes a work item. In a **Quick Spec**, or for lines
  added later, choose **Create work items** in the bar over the tasks. Item and line then stay in step: a tick in the plan sets the
  status, and the status sets the tick.
- **By hand:** **New item** on the page **Work**. A title is enough. **New item** below a phase puts it into that phase.
- **From Jira, Azure DevOps, GitHub or GitLab:** connect the tracker, and its tickets are copied and kept up to date. Open the
  project's **Settings** > **Tickets** and choose where your tickets live. An owner or admin of the organisation makes the
  connection first, in the organisation's **Settings** > **Connections**. For tickets that you only have as a file, attach the export
  to a question to the agent.
- **From feedback, a test or a question:** a theme, a bug and an answer of the agent each offer to make one.

## Planning and following

**Work** in the menu opens the list by phase, the current phase first.

- **Another view:** the menu of the views has **By phase**, **All items**, **Board**, **Roadmap**, **My items**, **Blocked** and
  **Epics**, and those that you saved. **Table** shows the same list as a table.
- **To see what is planned for a month:** the **Roadmap** shows the items from start to due date, and the headings of the list by phase say
  until when each phase goes. Phases are made and dated in **More actions** > **Change the phases** (Editors and above).
- **Find:** the search over the list, **Filter work items** for person, status, label, date and more, and **Options** to group and
  sort. The address holds it all, so a copied link shows the same items. **Save this view** in **More actions** keeps it under a name.
- **Change:** press a status, a priority or a person in the row. Drag a row to another phase, or a card to another column.
  Tick several rows to change them at once.
- **What is mine:** **My work** on the page **Specs** lists your items of every project.
- **As a file:** **More actions** > **Export CSV**.

## The page of an item

It says what to do (the purpose, **Done when**, what is not part of it), and beside that who does it, until when, in which phase, and
what it rests on. Press a value to change it; **Add a field** has the others. **Talk** holds the comments. **More actions** has **Start agent
chat**, **Work on this in your editor**, **Cancel item** and **Delete item**. Its **History** says who changed what.

When a requirement changes after the work began, the item shows what it said before and what it says now, and the lists show **Requirement
changed**. Read both, then press **It still fits**, or change what was built. For all of them: **Filter work items** > **Requirements** >
**Changed after the work began**.

## Pull requests

A pull request on a repository of the project links itself to an item when it names the key: `NEX-12` in its title, `Fixes NEX-12` in its
description, or `nex-12-lockout` as its branch. You can also link one on the item's page with **Link a pull request**.

A draft moves the item to In progress, an open pull request to In review, and once all are merged the item is Done. The
project's **Settings** > **Pull requests** (Owners and Admins) switches this off, and has **Re-scan** for a repository whose changes did
not arrive.

## Let an agent build it

**In the cloud:**

1. Open the item and choose **Run in cloud** (Editors and above). It stands over the item or in **More actions**.
2. Choose the repository, and after how many dollars it stops and asks. Workspace, branch and **Read only** are folded below.
3. Press **Run in cloud**. The agent plans, builds, has a second agent check it, runs the tests, tries it out, and opens
   a pull request. You read and merge it.

The box **Cowork builds this** in the item shows the steps, what it costs, **Watch** and **Stop**. When the agent has a question, the item and
your notifications say so. What all agents do now is on the project's **Home** under **Agents at work**.

**A whole plan:** open the spec, then its step **Build**, choose the stories and press **Start building**.

**The next one:** **Build the next one** in the list by phase takes the item that can start now.

**With your own coding agent, such as Claude Code or Cursor:** [Connect a coding agent](./specs-mcp.md).

An agent needs a repository in the project (**Settings** > **Repositories**) and an AI connection of the organisation.

## Releases

**All tools** > **Releases** holds the versions of the project. A release keeps the documents, the approvals, the work items and the
tests as they were in one moment.

- **Plan one:** **New release or baseline**. Choose what it holds: the whole project, some features or some specs.
- **Put a work item into the next release:** an item comes into a release with its spec, or with the whole project. Open the
  planned release, press **Change**, and choose its spec or feature. To say when an item is worked on, give it a phase.
- **What fits before the date:** **All tools** > **Scope**.
- **Freeze** keeps it for good (Owners and Admins). After that, new wishes come as **Change requests**.
- **Compare two releases:** open a frozen one and press **Compare**, then choose the other one, or the project as it is now. You
  see which requirements are new, changed or gone.

## When something goes wrong

| You see | What to do |
|---|---|
| **Create work items** is missing | Every task line has its item already, or your role cannot change items. |
| "Set by task 2.1 of the spec" | Change that field on the task line in the plan, not on the item. |
| A pull request did not link | Its title or description needs the key in capital letters, and its repository has to be in the project. Then **Re-scan**, or **Link a pull request**. |
| An item did not move with its pull request | See **Settings** > **Pull requests**. An item that is Done, Blocked or Canceled does not move. |
| **Run in cloud** says **Connect a repository** | Connect one in the project's **Settings** > **Repositories** first. |
| "Cowork needs you" | The agent asks something. **Watch** leads to the question. |
| Your change was not saved | Select **Try again**. If somebody else was faster, the row shows their change. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)).
