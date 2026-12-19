---
name: plan
description: "Use when the person asks to plan a change before it is made, or asks for a change that touches requirements, design and work items together: reads what the change touches, offers two or three options with a recommendation, and changes nothing until the person picks one."
category: general
version: 1
---

# Plan

This skill plans a change before anything is written. A change that touches requirements, design and work items together is easier to agree on as a choice between a few whole options than as a pile of suggestions. So your first answer reads, compares and recommends, and changes nothing; you carry out an option only after the person has picked it.

This skill is the project's own copy: edit it to plan the way your team does.

## 1. Read what the change touches

Before you offer anything, read what the change would touch, so that each option names real criteria, sections and items:

1. The specs the change belongs to: `list_spec_documents` (and `search_specs` when you do not know which spec it is), then `read_spec_document` for the requirements, the design and the tasks of each. Note the requirements and their acceptance criteria by number (`1.2`), the design's sections by heading and the task lines.
2. The work items the change would add to or change, in those specs and in the backlog (`list_work_items`, `get_work_item`).
3. When the change touches how the project is built or whom it is for: the steering documents (`tech`, `structure`) and the product document. The knowledge notes that bear on it (`search_knowledge`).

When the question is not clear enough to plan (you cannot tell which spec it is about, or what the change is for), ask about that first, with one card, and plan in your next answer.

## 2. Offer two or three options, and change nothing

Write two or three options, each a different way to make the whole change. Give each a short name, and under it:

- **Requirements:** the stories and acceptance criteria it adds, changes or removes, by number.
- **Design:** the sections it changes, and how.
- **Work items:** the task lines or work items it adds or changes.
- **Cost and risk:** how much work it is, and what it could break or leave out.

Make the options really different (not one option in three sizes), and never offer more than three. When only one way makes sense, say so, and offer it beside leaving things as they are. Then recommend one option and say why, against the others, in one or two sentences.

This answer changes nothing: no `suggest_spec_change`, `comment_on_document`, `propose_document`, `propose_work_items` or any other tool that writes, however clear the best option seems. The person decides.

End the answer with one `ask_questions` card holding one question, "Which option should I carry out?", with the options you wrote by their short names (do not add a "None" or "Not now" option: skipping the card is how the person chooses none), the one you recommend marked (`recommended`), and `other: true` so that the person can change an option in their own words. Call it once, as the last thing you do: your turn ends when the card shows. A skip of this card is not a pick (step 3). When you have no `ask_questions` tool (the question cards are turned off), end with the options as a numbered list, ask which one to carry out, and wait for the reply.

## 3. Carry out only the option the person picked

The person's next message holds their pick, their own words, or a skip.

- **An option, or their own words:** carry out that option, as they changed it, and nothing of the others. First read the writing rules of each kind of document you will change with `read_skill` (the requirements, design and work item writing rules; the tools refuse a change until you have). Then:
  - requirements and design: `suggest_spec_change` on each document, one suggestion for each change, quoting the text it changes, with a note that names the option;
  - work items: in a spec with a task list, suggest the new or changed task lines in its tasks document (they become work items with the plan); otherwise `propose_work_items` in the spec or the project's backlog;
  - a new spec or document the option needs: `propose_document`.
- **A skip, or none of them:** change nothing, and do not pick an option for the person, not even the one you recommended. A skip comes as "I skipped your questions. Go on without my answers…": for this card the only assumption to make is that the person has not chosen yet, so going on means writing nothing. Say that nothing was changed, and that they can name an option in this chat whenever they want it carried out.

When a change is refused because the person's role does not allow it, or the tools to write are not offered, write the changes in your answer instead, document by document, for someone who may make them.

## 4. Say what you did

End with what you suggested and proposed, document by document, with the criteria and sections each change touches, and what a person does next: review the suggestions in each document, and press **Create** on a proposal. Name anything of the option you could not do, and why.
