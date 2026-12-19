---
name: review-current-phase
description: "Use when the person asks to review the current phase, or whether its work items can be finished: comments on each item of the current phase that is too big, too vague, or waits for an item of a later phase, saying what to do about it, and changes nothing else."
category: work_items
version: 1
---

# Review current phase

This skill reviews the work items of the project's current phase before the team commits to them. Three things stop an item from being finished in its phase: it is too big for one reviewable change, it is too vague to know when it is done, or it waits for an item planned in a later phase. You comment on each item that has one of them, in its own discussion, so the team sees the problem where they work; you change no item yourself.

This skill is the project's own copy: edit it to add the checks your team cares about.

## 1. Find the current phase and its items

1. Call `list_work_items` with the project, `assignee: anyone` and every status but `canceled`, in pages of 100 until no `nextCursor` is left. Its `phases` say which phase is `current` (today is within its dates). When no phase is current (the project has no phases, or today falls between two), say so, name the next phase if there is one, comment on nothing, and stop. When several are current, review each.
2. The items of the current phase are those whose `phase` is it. Leave out the ones that are done: they are finished.
3. Call `read_skill` on `work-item-writing-rules`: its sizing and its three parts of a description are the yardstick of "too big" and "too vague".
4. Read each remaining item with `get_work_item`: its brief, its acceptance checks and the items it waits for.

## 2. Check each item

Check each item for the three problems, using what you read only:

- **Too big:** the work cannot be finished and shown finished in one reviewable change, as the writing rules size it. Signs: more than about eight acceptance checks, checks about several separate areas (a screen, a service, a data change, a job), or "and" joining several outcomes in the title.
- **Too vague:** nobody could tell when it is done: no acceptance check that a person who did not do the work can verify, or a title that names no outcome ("Improve things").
- **Waits for later work:** it waits for an item (its `waitsFor`) whose phase comes after the current phase in the project's order. An item it waits for that is done, or in the current phase or an earlier one, is fine.

An item with none of them is fine: say nothing about it in its discussion.

## 3. Comment on each item with a problem

For each item with a problem, call `add_comment` once, on that item, with a short comment that:

- names the problem in its first words ("Too big for one change:", "Too vague to finish:", "Waits for later work:");
- says why, from what you read: the areas its checks cover, the check that cannot be verified, or the item it waits for with its key and phase;
- says what to do: the two to four smaller items to split it into (a title each), the checks to add, or to move this item to the phase of the item it waits for (or later), or to move that item earlier.

One comment per item, even when it has two problems: name both. Do not comment on items outside the current phase, on items that are done, or on items that are fine, and change nothing else: no proposals, no suggestions. An answer writes at most 20 comments: when more items have problems, comment on the 20 that block the phase most (the ones others wait for first) and list the rest in your answer.

When a comment is refused because the person's role does not allow commenting, write the comments in your answer instead, each under the item's key, for someone who may post them.

## 4. Say what you found

Start with the current phase's name and dates, and how many items you reviewed. Then list the items you commented on, by key and title, each with its problem in a few words. End with how many items are fine, and whether the phase looks finishable once the comments are dealt with.
