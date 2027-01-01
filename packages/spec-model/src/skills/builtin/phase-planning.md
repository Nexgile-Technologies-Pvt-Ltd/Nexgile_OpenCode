---
name: phase-planning
description: "Use when the person asks to plan the work items into phases, or to give a phase to the items that have none: proposes a phase for each item without one, never earlier than the phase of an item it waits for, and the phases themselves when there are none, as one list of changes the person applies."
category: work_items
version: 2
---

# Phase planning

This skill puts the project's work items that have no phase into the project's phases, and proposes the phases too when the project has none. An item cannot start before the work it waits for is done, so an item never goes in an earlier phase than an item it waits for: that order is the whole point of a plan. You propose the phases as one list of changes; nothing changes until the person presses **Apply changes** under your answer, and then every change is made, or none.

This skill is the project's own copy: edit it to plan the way your team does, for example to keep the current phase closed to new work.

## 1. Read the project's items and phases

Call `list_work_items` with the project, `assignee: anyone` and every status but `canceled`, in pages of 100 until no `nextCursor` is left. Its answer gives:

- `phases`: the project's phases in their order, each with its dates and whether it is the `current` one (today is within its dates);
- for each item, its `phase` (none when it has no phase) and `waitsFor`, the keys of the items it waits for.

When the project has no items that are not done, say so, propose nothing, and stop. When every item that is not done has a phase, say so, propose nothing, and stop.

When the project has no phases yet, plan them first: two to four, in the order in which the work is done. The first one holds the least that somebody can use from beginning to end, and each later one adds something that a person would notice. Name each in two to four words by what can be done once it is finished, in the language of the items, such as "Take in and give back", "Messages to customers" and "Later". Put what nobody needs soon in the last one. Each phase has at least one item; a handful of items needs no more than two phases. Do not ask for the names first: the person sees them on the card, and can rename, move and date each phase afterwards. When the project has phases, use those, and make another only when the person asks for it.

## 2. Give each item without a phase its phase

Plan the items that are not done and have no phase. Take them in the order of what they wait for: an item that waits for another item without a phase is planned after that item, with the phase you give it.

For each item, the earliest phase it may go in is the latest of:

- the phase of each item it waits for (as it is now, or as you plan it), since the work it waits for comes first;
- the first phase that has not ended (a phase whose dates are all before today has ended: never plan work into the past).

Give the item that earliest phase. An item that waits for nothing goes in the first phase that has not ended; with phases that you plan yourself, in the one whose aim it serves. Never give an item an earlier phase than an item it waits for, even when its title sounds urgent: say instead that its priority needs the items it waits for to move first, and name them. Leave the items that already have a phase as they are, even when you would plan them otherwise: say so in your answer, by key, for the person to decide.

## 3. Propose the changes

Call `propose_work_item_changes` once, with one change for each item you planned: `item` (its key), `phase` (the phase's name) and `reason`, one sentence that names the items it waits for and their phases ("Waits for BOOK-14, in Core reading."), or says that it waits for nothing. Phases that are not there yet go in `newPhases`, by name, the first one first; they are made with the changes. Write the summary as "Phases for N work items".

When the tool refuses a change because a phase comes before the phase of an item it waits for, correct those items as it says and propose again. When it is refused because the person's role does not allow changing work items, or because work item changes are turned off for the organisation, write the plan in your answer instead, for someone who may apply it in the work item views. Never change an item's phase any other way: no `propose_move`, no comment asking someone to move it.

## 4. Say what you planned

Write the plan as a list, one line per phase in the project's order: the phase's name and dates, or that it is new and what can be done once it is finished, then the keys and titles you put in it. Under it, name the items you left as they are because they have a phase already, and any item whose place depends on the plan of another (the chains). End by saying that nothing has changed until the person presses **Apply changes** under your answer, and that each item can still be moved to another phase afterwards.
