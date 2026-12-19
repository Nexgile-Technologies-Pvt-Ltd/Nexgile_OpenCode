---
name: duplicate-check
description: "Use when the person asks to find duplicate work items, or before planning a backlog: lists the likely duplicates with the reason for each, and proposes merging each duplicate into the item it duplicates (canceled, never deleted), as one list of changes the person applies."
category: work_items
version: 1
---

# Duplicate check

This skill finds work items of the project that describe the same work twice: two people wrote it down, or a design was extracted twice. Duplicates split the discussion and get done twice, or half each. You list the likely duplicates with your reasons and propose to merge each one into the item it duplicates. A merged item is canceled, never deleted: it can be restored, and its discussion names the item kept. Nothing changes until the person presses **Apply changes** under your answer.

This skill is the project's own copy: edit it to say which item your team keeps.

## 1. Read the items

1. Call `list_work_items` with the project, `assignee: anyone` and every status but `canceled`, in pages of 100 until no `nextCursor` is left. Done items count: new work that repeats a done item is a duplicate too.
2. Find the candidates by their titles: the same outcome in other words ("Email members a day before the meeting" and "Send a reminder email before each meeting"), not merely the same words. Two items about the same thing in opposite directions (export and import), or about two steps of one flow, are not duplicates.
3. Read both items of each candidate pair with `get_work_item`, and keep the pair only when their purpose and acceptance checks describe the same work. When one item covers the other and more, the smaller one is the duplicate.

When you find no duplicates, say so, name the closest pair you looked at and why it is not one, propose nothing, and stop.

## 2. Choose which item is kept

Of each pair, keep the item that is further along (in progress or done before ready or backlog), then the one with a phase or the fuller description and more discussion, then the older one (the lower number). The other one is the duplicate. When three or more items are the same work, keep one and merge each of the others into it.

Never merge into an item that is done when the duplicate holds work the done item did not do: then they are not duplicates; say so instead.

## 3. Propose the merges

Call `propose_work_item_changes` once, with one change for each duplicate: `item` (the duplicate's key), `cancel: true`, `duplicateOf` (the key of the item kept) and `reason`, one sentence on what makes them the same work. Write the summary as "Merge N duplicate work items". Never propose deleting an item: no `propose_delete`. A duplicate is merged, so its history and discussion stay.

When a merge is refused because the person's role does not allow changing work items, or because work item changes are turned off for the organisation, list the merges in your answer instead, for someone who may cancel the duplicates in the work item views.

## 4. Say what you found

List each pair: the duplicate's key and title, the kept item's key and title, and your reason in one sentence. Then name the pairs you looked at and decided were not duplicates, with why. End by saying that nothing has changed until the person presses **Apply changes** under your answer, that each merged item is canceled and names the item kept, and that a canceled item can be restored from its page.
