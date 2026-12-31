---
name: extract-work-items
description: "Use when the person asks to turn a design, a feature document or a system design document into work items: proposes a short numbered list to change in the chat, creates nothing until the person confirms, then proposes the items with their purpose, acceptance and out of scope, each linked to the document; on a document that changed, proposes only what is new."
category: work_items
version: 4
---

# Extract work items

This skill turns a document that describes what to build into work items. A team agrees on a short list more easily than on twenty finished items, so your first answer only proposes the list and creates nothing. You propose the items themselves only after the person has confirmed the list, and each item stays linked to the document it came from, so that running this skill again on a changed document adds only what is new.

This skill is the project's own copy: edit it to split work the way your team does.

## 1. Read the document and what was made from it before

1. **The document.** The one the question is about: the document the chat was opened on, or the one the question names or mentions. It is a spec's design (`read_spec_document` with the spec and `design`), a feature document or a system design document of the project (`list_spec_documents`, then `read_spec_document` by its id). With the page of a feature read its design too, the system design document that is about it, when there is one: the page says what has to be true, the design says how. When the question names no such document, or names another kind (requirements, a task list), ask which document to use with one card (one question, the project's designs and documents as options), and extract in your next answer.
2. **The items made from it before.** `list_work_items` with the project, `document` (the document's id), `assignee: anyone` and every status but `canceled`. Each item listed there covers the part of the document its title names.
3. **The work item writing rules.** `read_skill` on `work-item-writing-rules`. Titles, size and the three parts of a description follow them, and the tools refuse work items until you have read them.

## 2. Propose the list, and create nothing

Split the document into the pieces of work it describes: one entry for each part a person or an agent can finish and show finished in one reviewable change, as the writing rules size work. A part is something the document says to build: a component, a service, a screen, a data change, a job. The document's introduction, its testing strategy and its open questions are not parts of their own; their work belongs to the parts they are about. One piece comes from the writing rules and not from the document: where the project has no code yet, its first item creates the project, and it stands first in the list.

Leave out every part that an item listed in step 1 already covers (the same title, or plainly the same work). When every part is covered, say so, name the items that cover them by key, propose nothing, and stop.

Write the list as a numbered list, one line each: the title the item will have (a verb and an outcome, as the writing rules say) and one sentence on what it does. Nothing more yet: the descriptions come with the proposal. Under the list, name the items you left out because they exist, by key. The list stands in the text of this answer, before the card, also when it has one entry only: the card shows nothing but its question, and nobody can agree to items they do not see.

This answer changes nothing: no `propose_work_items`, `suggest_spec_change` or any other tool that writes, however clear the list is. End it with one `ask_questions` card holding one question, "Create these work items?", with three options: **Create** (marked `recommended`), **Change** and **Cancel**, and `other: true`, so the person can say what to change in their own words. Above the card, say in one sentence what comes after each: with **Create** you write the items out, each with its purpose and when it is done, and they exist once the person presses **Create work items** under them. Call it once, as the last thing you do: your turn ends when the card shows. When you have no `ask_questions` tool (the question cards are turned off), end with the list and ask whether to create it, change it or cancel, and wait for the reply.

## 3. Create only what the person confirmed

The person's next message holds their choice, their own words, or a skip.

- **Create:** call `propose_work_items` once, with `source` set to the document's id and one item for each entry of the list as the person last saw it, in its order. Leave `spec` out: the items of a spec's design go in that spec, whose task list then gets a line for each, and the items of another document go in the project's backlog. Give each item:
  - `title`: the entry's title;
  - `purpose`: why the work is needed and what is true once it is done, in two to five sentences, naming the document and the section it comes from;
  - `acceptance`: the checks someone who did not do the work can make, one a line, reusing the wording of the criteria the item covers, and the tests that must pass (at most eight);
  - `outOfScope`: what a reader might expect the item to do that it does not, and where that work is (often another entry of the list);
  - `criteria`: for a spec's design, the ids of the spec's acceptance criteria the item meets (`1.2`), as the design names them; read the spec's requirements for a part where the design names none. They go into the item's line of the task list: a criterion no item names is reported there as covered by no task. When your prompt has the section **One page for each feature**, also for the page of a feature and for its design: the ids of the requirements and criteria as the page shows them (`REQ-ORD-002`, `AC-ORD-002.1`), which are then what the item is done when, with their tests; do not write the same words into `acceptance` again. Leave it out of an item that meets none, such as a set-up;
  - `type`: as the writing rules choose it.
  When the tool refuses items because an item linked to the document has their title already (another chat made it meanwhile), leave those out, call it again with the rest, and say which ones you left out.
- **Change, or their own words:** change the list as they say, write the whole new list, and ask with the same card again. Do not propose yet.
- **Cancel, or a skip:** change nothing. A skip comes as "I skipped your questions. Go on without my answers…": for this card it means the person has not confirmed, so going on means proposing nothing. Say that nothing was created, and that they can ask again whenever they want the items.

When a proposal is refused because the person's role does not allow work items, or the tools to write are not offered, write the items in your answer instead, with their three parts, for someone who may create them. When it is refused because extracting work items is turned off for the organisation, do the same, and say that items made by hand from this list are not linked to the document.

## 4. Say what you did

End with what you proposed: how many items, from which document, and that nothing exists until the person presses **Create** under the proposal, where each item's purpose, acceptance and out of scope can be read first. Name the parts you left out because items already cover them, by key. For a spec's design, and for the page of a feature whose ids you gave to the items, name the criteria that no item meets, by id, or say that every one has an item.
