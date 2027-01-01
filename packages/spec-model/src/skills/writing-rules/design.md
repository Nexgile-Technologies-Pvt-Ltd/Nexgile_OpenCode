---
name: design-writing-rules
description: "How this project writes designs: the sections of design.md at each level, how a design traces to the requirements, and what it leaves to the tasks. Read it before writing or changing a design document or a system design document."
category: design
rules: [design.write]
version: 5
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

## Pages of the whole system

A system design document of the scope overview, service or module describes the system as it is. Whoever starts tomorrow reads these pages first, a person or an agent: they say what runs, what each part answers for, and what must not be broken.

What holds for all of them:

- **Lines behind every statement about the code**, as `#[[file:<repository>//<path>#L10-L20]]`, right behind the statement. The lines hold what the sentence says.
- **What was concluded says so:** a sentence that the code does not show directly begins with "Concluded:" and says from what.
- **A decision has its reason and the place where it is said:** a commit, a ticket, a document, a remark. Where nothing says it, write "reason not known", and ask. A reason that only sounds right is worse than none.
- **A feature is linked, not repeated.** Amounts, deadlines, messages and what a person sees stand on the page of the feature.
- **Settings by their names,** with what holds when nobody sets them: a number has its unit ("14 days"). Of a key, an address, a user or a password never a value.
- **What nobody knows has a section of its own**, with who may know it.

### A part that runs

A service, an application or a job (scope service). It says what the part is responsible for and what it leaves to which other part; what it offers and to whom (routes, events, messages); the data that only it writes, by its fields; for each thing it uses, what happens here while that is away: what was written before the call failed and stays, and whether the next try still finds it; its settings, and whether each is read at the start or at its first use; how it is started, tested and deployed; what looks wrong and is there on purpose; the decisions; and what is not known.

A good page is short and exact. In part:

```markdown
## Responsibility

Library Loans lends books and takes them back. It does not know who may borrow: Members decides that, and this part asks for each loan #[[file:acme/library//loans/src/lend.ts#L18-L31]].

## Interfaces

| What | Who uses it | Where |
| --- | --- | --- |
| `POST /loans` | Web app, desk app | #[[file:acme/library//loans/src/routes.ts#L12-L40]] |
| Event `loan.overdue` | Letters | #[[file:acme/library//loans/src/overdue.ts#L22-L29]] |
| Message `member.left` in: ends the holds of that member, and sends `hold.ended` for each | Members | #[[file:acme/library//loans/src/members-left.ts#L9-L26]] |

## Depends on

- **Members:** may this person borrow. While it does not answer, a loan is refused with 503 after two seconds, and nothing is stored #[[file:acme/library//loans/src/lend.ts#L20-L27]].
- **Queue:** `loan.overdue`. While it is away the event stays in the table `outbox` and is sent later #[[file:acme/library//loans/src/outbox.ts#L8-L35]].
- **Print room:** the slip of a loan. While it is away no slip is printed, and none is later: the loan is `slipped` before the call, and the next round looks only for `new` #[[file:acme/library//loans/src/slips.ts#L11-L24]].

## Settings

| Name | What it changes | When nobody sets it |
| --- | --- | --- |
| `LOAN_DAYS` | How long a loan lasts | 21 days #[[file:acme/library//loans/src/settings.ts#L6]] |
| `DATABASE_URL` | Where the loans are stored | The part does not start |
| `PRINT_ROOM_KEY` | Opens the print room | The part starts, and the first slip fails: it is read there #[[file:acme/library//loans/src/slips.ts#L13]] |

## Do not clean this up

- The two reads of the same copy in `lend` #[[file:acme/library//loans/src/lend.ts#L33-L46]]: do not clean this up, because the second one holds the lock. With one read, one copy was lent twice (commit `4c1e9ab`).

## Decisions

- Overdue loans are looked for once a night and not at each request, because the desk was slow on Mondays (ticket LIB-212).
- The table `outbox` is emptied after 14 days #[[file:acme/library//loans/src/outbox.ts#L41]]. Reason not known.
```

### A shared piece

Code that two or more parts use (scope module). It says what the piece promises to those who use it, what it offers, who uses it and for what, what breaks in which part when it changes, and what has to be released together.

A good page, in part:

```markdown
## Purpose

Dates of the library: opening days, and the day on which a loan ends. It promises that a loan never ends on a day on which the library is closed #[[file:acme/library//packages/calendar/src/due.ts#L9-L24]].

## Used by

- **Library Loans** asks for the end of each loan #[[file:acme/library//loans/src/lend.ts#L52]].
- **Letters** writes the date into a reminder #[[file:acme/library//letters/src/reminder.ts#L17]].

## When it changes

- `dueOn` gives a day without a time. When it gives a time, Letters prints it, and Library Loans compares it with a day and finds loans overdue on their last day. Release all three together.
- A new closing day changes no loan that began before it #[[file:acme/library//packages/calendar/src/due.ts#L26-L33]].
```

Not a good page: "This service handles loans. It uses the database and has error handling. Settings can be configured." Nobody can do anything with it: it names no line, no part, no reason, and it would be true of any service.

## What does not belong in a design

- New requirements. A behaviour the requirements do not state goes there first.
- The plan of work: steps, order, estimates and owners belong in the tasks.
- Code beyond signatures, types and short examples. Whole functions belong in the code.
- Secrets, credentials, internal addresses or real customer data, even as examples.
- The story of how the design was reached, beyond the decisions and their reasons.

## Before you finish

- Every acceptance criterion is cited at least once, and every component traces back to a criterion.
- Every section of the layout is filled in, or says why it does not apply.
- On a page of the whole system: every statement about the code has its lines, or says that it was concluded, and every link opens them.
- Every choice gives its reason, and every error case says what the person or the caller sees.
- Someone who did not see the conversation could write the tasks from this design alone.
