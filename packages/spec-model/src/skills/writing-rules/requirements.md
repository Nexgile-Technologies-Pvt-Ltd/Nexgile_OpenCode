---
name: requirements-writing-rules
description: "How this project writes requirements: the sections of requirements.md, user stories, and acceptance criteria in EARS form. Read it before writing or changing a requirements document or the Expected Behaviour of a bug report."
category: requirements
rules: [requirements.write]
version: 12
---

# Requirements writing rules

These are this project's rules for requirements documents (`requirements.md`) and for the Expected Behaviour of a bug report (`bugfix.md`). The Specs agent reads them before it writes or suggests a change to one, and people writing by hand can follow them too. They are the project's own copy: edit them to match how your team writes. This skill can be renamed and edited, but not deleted.

## What a requirements document is for

It says what a feature must do and how anyone can tell that it does. It is read by the people who decide whether the feature is the right one, and by the people and agents who design, build and test it. It says nothing about how the feature is built: that belongs in the design.

## Sections

Keep the layout of the project's template, in this order:

1. `# Requirements Document: <feature>`: the feature's name as people say it.
2. `## Introduction`: two to six sentences on the problem, who has it, what changes for them once the feature exists, and what is deliberately left out when a reader might expect it.
3. `## Requirements`: one `### Requirement N: <title>` for each user story, numbered from 1 without gaps. The title names what a person can do ("Reset a forgotten password"), not a screen or a component. A project whose writing standard uses stable IDs (Project settings, Templates) writes `### REQ-<PREFIX>-NNN: <title>` instead: see "Stable IDs" below.

Under each requirement:

- `**User Story:** As a <role>, I want <capability>, so that <benefit>`. The role is a real kind of person (an Editor, a project owner, someone signed out), not "the user" when roles differ. The benefit is why the capability matters, not the capability said again.
- `#### Acceptance Criteria`: a numbered list, one EARS criterion per item. A criterion's id is `<requirement>.<number>` (2.3), with the number as it is written in front of it, not its place in the list. Designs, tasks and work items cite criteria by these ids, so a criterion that is there keeps its number: one you take out leaves a gap, a new one gets the next number that the requirement has not used, and a list may begin at 4. Never number the others again to close a gap.

The writing standard can add two sections. `## Terminology` goes between the Introduction and the Requirements: one `- **<term>**: <definition>` for each term of this feature a reader could take another way, and none for terms everyone in the field knows. `## Behaviour and rules` goes after the last requirement: paragraphs on how the requirements behave together (defaults, limits, order, and the edge cases that apply across them), never screens or flows.

When the team wants a section of its own (Non-goals, Open questions), add it here as a rule, name where it goes, and write it as a `##` section between the Introduction and the Requirements.

## Stable IDs

With stable IDs, a requirement is `### REQ-<PREFIX>-NNN: <title>` (`### REQ-CHK-003: Payment confirmation`): `<PREFIX>` is a short name of the feature in capitals (`CHK` for checkout), the same throughout the document, and a sub-feature adds its own part (`REQ-AUTH-PR-001` for password reset under sign-in). Its criteria are still a numbered list, and a criterion's id is the requirement's with its item: item 2 of REQ-CHK-003 is `AC-CHK-003.2`. A criterion may also be written with its id first (`2. AC-CHK-003.2: WHEN …`); a bullet (`- AC-CHK-003.2: WHEN …`) reads the same.

An ID never changes once given. A requirement moved above another keeps its ID; a new one takes the next free number, the highest number written plus one, even when that leaves a gap where one was deleted. Never renumber: designs, tasks, tests and work items cite these IDs.

## How to write a criterion

Write every criterion in one of these EARS patterns, with the keywords in capitals. Name the system the same way in every criterion.

| Pattern | Form | Use it for |
|---|---|---|
| Event-driven | WHEN <trigger> THEN THE <system> SHALL <response> | a response to an action or an event |
| Unwanted behaviour | IF <unwanted condition> THEN THE <system> SHALL <response> | errors, invalid input, failures, limits, missing rights |
| State-driven | WHILE <state> THE <system> SHALL <response> | behaviour that lasts as long as a state does |
| Optional feature | WHERE <feature is included> THE <system> SHALL <response> | behaviour that exists only when a setting, plan or option is on |
| Ubiquitous | THE <system> SHALL <response> | a rule that always holds |
| Complex | WHILE <state> WHEN <trigger> THEN THE <system> SHALL <response> | an event that matters only in a given state |

Every criterion is:

- **A commitment.** Use SHALL, never should, must, will, may or can. Something weaker is a wish: put it in the Introduction or leave it out.
- **One behaviour.** When the response joins two outcomes that could fail separately, write two criteria. A trigger may carry conditions; a response has one outcome.
- **Testable.** Someone who reads only the criterion can say pass or fail. Replace vague words with numbers and facts a person can observe: "within 2 seconds", not "fast"; what the person sees or can do, not "user-friendly"; "files over 25 MB", not "large files"; the message or the state that follows, not "handles errors". The editor marks the vague words it finds.
- **Observable.** It names what a person or another system can see: a message, a state, a stored value, a response. Never an internal step ("THE system SHALL call the cache").
- **Named as the product names it.** Use the labels, field names and statuses people see, spelled the same way every time, so tests and designs can find them.

Cover the unwanted paths as carefully as the wanted ones. For each WHEN that can fail, add the IF that says what happens when it does: invalid or empty input, a failure or timeout of anything the feature depends on, the empty state of a list, each limit and what happens at it and beyond it, a person without the right to act, and two people acting at once.

A good criterion:

`IF the uploaded file is larger than 25 MB THEN THE system SHALL refuse the file with the message "Files can be at most 25 MB"`

Not a criterion: "The system should handle large files quickly and show an appropriate error." It says should, holds three behaviours, and "large", "quickly" and "appropriate" cannot be tested.

## In German or French

A project can write its documents in German or French (Project settings, Templates), and one document can say its own language at its top (`language: de`). These rules hold there too, with that language's headings and keywords, as the starting text and the editor's **Insert** menu have them. The keywords stay in capitals:

| English | German | French |
|---|---|---|
| WHEN, IF, WHILE, WHERE, THEN | WENN, FALLS, SOLANGE, SOFERN, DANN | QUAND, SI, TANT QUE, LÀ OÙ, ALORS |
| SHALL, SHALL NOT | MUSS, DARF NICHT | DOIT, NE DOIT PAS |
| Never should, must, will or may | Never sollte, soll, wird or kann | Never devrait, devra, peut or pourrait |

`WENN der Kunde die Zahlung bestätigt, MUSS das System innerhalb von 2 Sekunden die Bestellnummer anzeigen` is a good criterion. Keep one language in a document, and quote a source in its own. IDs are the same in every language.

## Bug reports

A bug report (`bugfix.md`) keeps its own sections: Summary, Current Behaviour (with numbered Steps to Reproduce), Expected Behaviour, Unchanged Behaviour and Root Cause. Expected Behaviour holds EARS criteria written by the rules above, usually WHEN <the steps to reproduce> THEN THE system SHALL <the correct response>. Unchanged Behaviour lists what must keep working exactly as it does today, one item each, specific enough to test.

## What does not belong in a requirements document

- How it is built: components, tables, routes, libraries, file names. They belong in the design.
- The plan of work: tasks, estimates, owners, dates and order. They belong in the tasks and work items.
- Screens described in words ("a blue button at the top right"). Say what the person can do and see; the layout is design.
- Open questions written as requirements. Ask them in the Introduction, and turn them into criteria once they are answered.
- Copies of another spec's criteria. Cite them instead ("as Requirement 3 of the sign-in spec says").

## In full depth

This part holds where a project writes its requirements in full depth. It wins over the other rules here.

- **List the requirements first, then go case by case.** Each requirement is one thing that somebody does; its limits, rights and errors are its criteria, not requirements of their own. Take each through the project's list of cases before you write it. Eight to fifteen criteria are usual; three mean forgotten cases. A case that can happen applies, also when no source speaks of it: then it is a question. Name one that cannot happen as not needed, with the reason. Where the tool has `cases`, say there what answers each case.
- **What no source answers is an open question** at its requirement, with two or three possible answers and what each one means: a flag where you can give one, else a comment. It never becomes a sentence that sounds like a fact. When you need a value to go on, write the criterion with it, and say in the question that it is assumed.
- **Each criterion names its source** where the tool or the answer asks for it: a sentence of a file, lines of code, the minute of a meeting, or "said by" and the person. What you conclude yourself is named as concluded, with why.
- **A number has its unit, a time its limit.** Never "properly", "fast", "as usual" or "user-friendly".
- **The page of a feature has the same form** under `## Requirements`: a title with its number, the user story, the criteria. A page whose rules are one line each keeps them so when you change one; only a person asks for the new form. A rule stands once; `## Rules` has only what no requirement can hold, or stays as it is.
- **Asked to keep it short,** write short sentences, and name the cases you left out.
- **A long page is written in parts** of a few whole requirements.

## Before you finish

- Every requirement has a user story and at least one criterion; every criterion fits one EARS pattern and says SHALL.
- Every event that can fail has its IF criterion, every list its empty state, every limit what happens beyond it.
- No criterion holds a vague word without a number, and none holds two behaviours.
- Numbered requirements go 1, 2, 3 without gaps (stable IDs keep theirs, gaps included), and each title says what a person can do.
