---
name: work-item-writing-rules
description: "How this project writes work items and task lists: titles, types, priorities, each item's purpose, acceptance and out of scope, links to requirements, dependencies, and how big an item may be. Read it before creating or changing work items or a tasks.md."
category: work_items
rules: [work_items.write]
version: 8
---

# Work item writing rules

These are this project's rules for work items and for a spec's task list (`tasks.md`), from which work items are made. The Specs agent reads them before it writes or proposes work items or tasks, and people writing by hand can follow them too. They are the project's own copy: edit them to match how your team plans work. This skill can be renamed and edited, but not deleted.

## What a work item is for

A work item is one piece of work that one person or one agent can pick up, finish, and show to be finished without asking anyone what was meant. It points to the requirements it meets and the design it follows; it does not repeat them.

## Title

- Start with a verb and name the outcome: "Refuse uploads over 25 MB", "Add the Skills tab to the project page". Not "Uploads", "Bug" or "Small fixes".
- Keep it to one line of about 80 characters, without keys, dates or status words such as WIP or URGENT: the key, the status and the priority are fields of their own.

## Type, priority and status

- **Type:** `feature` for new behaviour, `bug` for behaviour that is wrong today, `chore` for work no user sees (upgrades, clean-up, tooling), `test` for tests only, `docs` for documentation only.
- **Priority:** `urgent` when it stops people working now and other work waits, `high` when the current goal needs it, `medium` when it is planned but blocks nothing, `low` when it would be nice to have, `none` when nobody has judged it yet. If everything is high, nothing is.
- **Status:** a new item starts in the project's default status (Backlog unless the project changed it), or in a `ready` status once it is described well enough to start. Then `in_progress`, `in_review` and `done`, or `canceled`. These are categories: a project names its own statuses within them, so call a status by the project's name for it. `blocked` always comes with the reason and what would unblock it.

## Description

Every item has three parts:

- **Purpose:** why the work is needed and what is true once it is done, in two to five sentences. Name the spec, requirement or bug it comes from.
- **Acceptance:** a list of checks, each one observable and testable by someone who did not do the work ("Uploading a 30 MB file shows 'Files can be at most 25 MB' and stores nothing"). Reuse the wording of the acceptance criteria the item covers rather than restating them loosely, and name the tests that must exist and pass.
- **Out of scope:** what a reader might expect the item to do that it does not, and where that work is tracked instead.

Link the item to the criteria it meets (ids such as 1.2, with the number written in front of the criterion, never its place in the list), to the items it depends on, and to the pull requests that do it.

## Size

- One item is one reviewable change: as a rule one pull request, finished in one to three days by one person, or in one run by an agent.
- Split an item when it needs more than one pull request, changes unrelated parts of the system, has more than about eight acceptance checks, or when part of it would be useful released on its own.
- Do not split below the point where a piece can be checked on its own: writing a function and writing its tests is one item, not two.
- When an item is too unclear to size, make a first item that finds out: a short investigation with a time limit and a written answer as its result.

## Dependencies and order

- Declare a dependency only when one item cannot start, or cannot be checked, before another is done. Items without a real dependency can run in parallel, so do not chain them for neatness.
- Allow no cycles. Two items that depend on each other are one item, or need a third that both depend on.

## Task lists

Work items are made from the tasks of a spec, so every task follows the rules above, and the list follows the project's layout:

- `# Implementation Plan`, then one `- [ ] N. <title>` per task, with sub-tasks `- [ ] N.M <title>` indented under a large task.
- Under each task, bullets that say what to do, then `_Requirements: 1.1, 2.3_` naming the criteria it covers, and `_Depends: N_` for each real dependency.
- A task that no criterion asks for (it creates the project, or checks each pull request) says so with `_Requirements: none_`. What such a task is for goes into its bullets.
- When a task has sub-tasks, each sub-task has its own `_Requirements:_` line with the criteria it meets, and the task itself has none: each sub-task becomes a work item of its own, and whoever builds it sees only its own line.
- Mark a task that is nice to have (extra tests, extra docs) as optional with `- [ ]*`.
- Every task and sub-task is a step that can be finished and checked on its own, and includes its tests: none only writes the tests of another. Every acceptance criterion is covered by at least one task.
- Parts that nothing starts are not finished. When the design adds something that runs or is opened (a service, a scheduled job, a route, a page, a command), one task connects it to what starts it in the product: the entry point, its registration and its configuration, beside those of its neighbours. Its test starts it that way and uses it, instead of calling the parts.
- A repository without code has nothing the tasks can be built into. There one task creates the project, and every task that needs it depends on it: the build, the entry point that starts the product, a test that starts it, a README that says how to build, test and run it, and the check that builds and tests each pull request.
- A bug's tasks start with a test that reproduces the bug and fails, then the fix, then the tests that guard its Unchanged Behaviour.

## What does not belong in a work item

- The design itself. Link to it and name the section instead of copying it.
- Deployment, release, or acceptance testing by users as tasks of a spec: they are not steps an agent can finish and check in code.
- Unrelated changes collected because they touch the same file.
- Secrets, credentials or real customer data, even as examples.

## Before you finish

- Every title starts with a verb and names an outcome.
- Every item has a purpose, acceptance checks that can be tested, and its out of scope, and cites the criteria it meets.
- No item needs more than one pull request, no dependency is declared that is not real, and there are no cycles.
- Every acceptance criterion of the spec is covered by at least one item or task.
- Something starts whatever the items build: with all of them done, a person can use it without another change.
