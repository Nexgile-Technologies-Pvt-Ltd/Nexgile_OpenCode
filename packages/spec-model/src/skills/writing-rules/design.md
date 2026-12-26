---
name: design-writing-rules
description: "How this project writes designs: the sections of design.md at each level, how a design traces to the requirements, and what it leaves to the tasks. Read it before writing or changing a design document or a system design document."
category: design
rules: [design.write]
version: 3
---

# Design writing rules

These are this project's rules for a spec's design document (`design.md`) and for the project's system design documents. The Specs agent reads them before it writes or suggests a change to one, and people writing by hand can follow them too. They are the project's own copy: edit them to match how your team designs. This skill can be renamed and edited, but not deleted.

## What a design is for

A design says how the requirements will be met, in enough detail that the tasks can be written from it and a reviewer can find the risks before any code exists. It answers how and why this way; the requirements answer what, and the tasks answer in which steps.

## Sections

Keep the layout the spec was created with:

- **Design:** Overview, Architecture, Components and Interfaces, Data Models, Error Handling, Testing Strategy.
- **High-level design:** Overview, Architecture, Components, Data Flow, Key Decisions, Risks and Non-Functional Requirements. Stay at the level of components and the contracts between them.
- **Low-level design:** Overview, Modules and Files, Interfaces, Data Models, Algorithms and Logic, Error Handling, Testing Strategy. Be concrete enough that every task can be built without designing again: every file to add or change, and exact signatures and types.
- **Fix design** (a bug): Root Cause Analysis, Fix Approach, Alternatives Considered, Regression Risk, Test Plan.

A system design document keeps the sections of its scope (overview, service or module) and describes the system as it is, not one change to it.

What the sections hold:

- **Overview:** the change in one short paragraph, the requirements it meets, and what it deliberately does not do.
- **Architecture:** the parts involved and how they connect. Add a Mermaid diagram where several parts interact, and name every box of it in the text.
- **Components and Interfaces:** each component added or changed, with its responsibility in one sentence, what it exposes (functions, routes, events, messages) with their inputs, outputs and errors, and who calls it.
- **Data Models:** each entity, table or message added or changed: its fields with their types, which are required, their limits, and how existing data moves to the new shape.
- **Error Handling:** each failure the requirements name (their IF criteria) and how the design meets it: what is refused, retried, logged or shown, and to whom.
- **Testing Strategy:** which tests prove which criteria (unit, integration, end-to-end), and what is checked by hand and why.

## How to write a design

- **Trace every decision to the requirements.** Cite criteria by their ids ("meets 2.1 and 2.4"): the number written in front of the criterion, never its place in the list. A list with a gap, or one that begins at 4, is as it should be, since criteria keep their numbers when others are taken out. Every criterion is met somewhere in the design; say so when existing behaviour already meets one. When the design needs something the requirements do not ask for, add it to the requirements first, or record it as a decision with its reason.
- **Build on what exists.** Name the modules, tables, routes and screens the design extends, by their real names. Do not describe a second version of something that already exists.
- **Decide, and say why.** For each real choice, name the option chosen, the alternatives and the reason: cost, risk, consistency, a limit. A design that lists options without choosing one is not finished.
- **Be exact.** Give names, types, limits, status codes and error codes. Not "an appropriate error" but its code and message; not "a cache" but what is cached, under which key, and when it is cleared.
- **Cover the unhappy paths.** The failure of each dependency, concurrent changes, rights, limits, retries and what a retry must not do twice, and what happens to data that exists already.
- **Name the constraints that apply:** access rights, privacy (what is never logged or sent elsewhere), performance targets with numbers, accessibility, and compatibility with what is already released.
- **Keep it easy to review.** Short paragraphs, lists and tables rather than long prose, and one clear design rather than a catalogue of possibilities.

## What does not belong in a design

- New requirements. A behaviour the requirements do not state goes there first.
- The plan of work: steps, order, estimates and owners belong in the tasks.
- Code beyond signatures, types and short examples. Whole functions belong in the code.
- Secrets, credentials, internal addresses or real customer data, even as examples.
- The story of how the design was reached, beyond the decisions and their reasons.

## Before you finish

- Every acceptance criterion is cited at least once, and every component traces back to a criterion.
- Every section of the layout is filled in, or says why it does not apply.
- Every choice gives its reason, and every error case says what the person or the caller sees.
- Someone who did not see the conversation could write the tasks from this design alone.
