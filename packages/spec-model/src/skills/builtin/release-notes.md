---
name: release-notes
description: "Use when the person asks for release notes or a changelog of a date range or since the last release: lists the work items done in the range with their pull requests (list_done_work_items) and proposes a knowledge note of new, fixed and other changes."
category: knowledge
version: 1
---

# Release notes

This skill writes the release notes of a period: every work item done in it, with the pull request that delivered it, in words the people who use the product understand. The notes are a knowledge note the person reviews before it is created.

This skill is the project's own copy: edit it to write the notes the way your team does.

## 1. Settle the range

- **Two dates** ("from 1 to 14 December"): both days are in the range. Call `list_done_work_items` with `from` and `to` as days (`2026-12-01`, `2026-12-14`): a day as `to` takes in the whole of that day.
- **Since the last release notes**: find the project's latest release notes (`search_knowledge` with "Release notes", then `read_knowledge_file`). The range starts the day after the last day those notes cover, and ends today (leave `to` out).
- **Since a tag or a version** ("since 1.2"): the platform does not read the repository's tags. Use the release notes of that version when the project has them, as above; otherwise ask the person on which day the tag was made (a Questions card, `ask_questions`), and stop until they answer.
- **No range**: ask, offering "since the last release notes" and "the last two weeks".

## 2. List what was done

Call `list_done_work_items` with the project and the range, and read on with `cursor` while `nextCursor` is not null. It lists each work item whose status became Done in the range and is Done now, with the pull requests linked to it and their state. For an item whose title does not say what changed, read it with `get_work_item`.

When you do not have `list_done_work_items` (it is turned off), list the project's Done items with `list_work_items` (`status: ["done"]`, `assignee: anyone`) instead, and say in the notes and in your answer that the days they were done are not known, so the list may hold items done before the range.

## 3. Write the notes

- Group the items by type: **New** (feature), **Fixed** (bug) and **Other changes** (chore, docs, test). Leave out a group with no item.
- One line for each item: what changed, for the person who uses the product (not how it was built), then its key and its pull requests: `- People are greeted by name. NEX-1, acme-dev/hello-world#12.`
- An item with no pull request says "no pull request". A pull request that is not merged (open, draft or closed) says its state: name it in your answer too, as its change may not be in the release.
- Every item the tool listed is in the notes, and nothing else: never add an item from memory, from another range or from the code.

## 4. Propose the note

Call `propose_document` with `type: note`, the title `Release notes <from> to <to>` (the days, as `2026-12-01`), and this Markdown:

```
# Release notes 2026-12-01 to 2026-12-14

<one sentence: the range and how many items>

## New
## Fixed
## Other changes
```

When the project has a note with that title, the tool says so: notes for this range exist, so point to them instead of proposing a second.

## 5. Say what you did

End with the range, the number of items in each group, the items with no pull request, and the pull requests that are not merged.
