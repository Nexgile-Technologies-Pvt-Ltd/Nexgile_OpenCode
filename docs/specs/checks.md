# Checks

The checks of a spec's documents and of a project's product and steering documents (SPC-08). One pure function,
`runSpecChecks(files, options)` in [`packages/spec-model/src/checks.ts`](../../packages/spec-model/src/checks.ts), runs
every check on the Markdown the repository export writes. The web app runs it in the browser while people type; the
API runs it on the stored Markdown for agents (SAG-01, HND-01) and adds the one check a browser cannot run, ART-23's
credential check. The same text gives the same findings in both.

## In the editor

- The open document is serialized with SPC-15's serializer 400 ms after the last change (anyone's) and checked, with
  the spec's other documents as stored, in a Web Worker (`apps/web/src/specs/checks/`). Typing never waits for it.
- The checks start once the document has loaded (its collaborative content has arrived), so the first run is never of
  an empty document. A document that is there is checked at once, without that wait: the number of what was found stands
  with the rest of the page. One of more than 1,000 blocks is drawn first.
- Each finding of the open document is underlined on its text: an error wavy, a warning dashed, an info dotted, in the
  severity's colour. The findings on the same text are one underline, in the most severe one's style, naming every
  code (`data-check-code`) and giving every finding's words; a finding on part of an underlined text (a placeholder
  in a line that is not EARS) has its own line below. Hovering an underline shows its words; with the caret inside
  one, its words are shown (and said) under the editor.
- A document that nobody has written yet (headings, and the notes and blanks of its template) has no underlines: what is
  still missing stands in the list alone. In a sentence of the template that somebody has not finished, only the blanks are marked. The words
  under the editor are said without the code of the check.
- The checks read the text without what is only suggested. A line with a suggestion that waits keeps its underlines and
  the marks behind it (its tests, its sources) all the same.
- Only the underlines in and near the part of the document on screen are drawn (about a screen of text either side,
  followed as the page scrolls), so a large document with hundreds of findings types as fast as one with none. The
  section **Checks**, the words at the caret and choosing a finding cover every finding.
- The section **Checks** of the side panel lists the findings grouped by the check that found them, each with its
  severity, code, words and line. Choosing one selects its text. Findings in the spec's other documents (a criterion
  of `requirements.md` that no task in `tasks.md` covers) are listed with their file.
- When the worker throws, cannot start, or takes longer than 5 s for one run, the underlines go (never left on the
  wrong lines), the tab shows **Checks unavailable** with **Retry**, and the failure is reported with the document id
  and the error's name only. The worker is started again on Retry, and by itself at most once a minute.
- The project's terms ([terms.md](terms.md)) are read at most every 30 s while the document is open, and a list that
  changed starts another run. **Replace** under a word that is not to be used adds a suggestion with the agreed one; it
  shows to people who may suggest. System design documents are checked for terms and placeholders only, and so is the page
  of a feature, except for its numbered requirements: they are checked like those of a spec (the EARS
  form, words without a measure, what is written twice, a requirement that says nothing about what goes wrong).
- A vague word that the catalogue of quality targets has questions for ("fast", "secure") has **Set a target**, which
  opens [Choose quality targets](quality-targets.md) with that topic, for people who may edit the document. Which criteria
  have an Active test case is read when the document has a quality target, and again when a test case changes; until it is
  known nothing is said about any target.
- The credential warnings come from the API's checks route and are listed (not underlined: they are about the stored
  text). It is read when the document opens and at most every 30 s while its text changes, each time some seconds after
  a change, since the stored text follows it; the last change is always read, without another one.

## Insert EARS criterion

In a requirements document, **Insert EARS criterion** (the document's menu, the bar at selected text, or `/` typed in
an empty line inside a requirement's acceptance criteria) picks one of the six EARS patterns, shows its description and
example, takes its parts (each may stay empty) and inserts the criterion at the end of the Acceptance Criteria of the
requirement the cursor is in, as `N. ` and the pattern with its parts. `N` is the highest number of that list plus one:
existing numbers never change, since a criterion's id is its number as written. A requirement with an Acceptance
Criteria heading but no list gets a list starting at 1; with the cursor in an empty item of the list, the criterion
fills that item. A part left empty stays `<placeholder>`, and the checks list it as `SPEC_PLACEHOLDER`.

The six patterns, their examples and the criterion are in the document's language (LNG-3): in a German document,
Event-driven is `WENN …, MUSS … …`. The names and descriptions of the patterns stay in the app's language.

Under a requirement with a stable ID (`### REQ-CHK-003: …`) the dialog names the new criterion's ID
(`AC-CHK-003.3`). Criteria written with their ID first (`- AC-CHK-003.2: …`, `- 3.2 …`) count when the next number is
worked out, so it is never one already written; when such a bulleted list is a stable requirement's only list, the new
criterion goes at its end with its ID written first. With the cursor in a section that is not a requirement (such as
Behaviour and rules after the last one), the dialog says where to put the cursor instead.

## Insert requirement

**Insert requirement** (the menu of a requirements document) adds a requirement with the next free ID after
the last one, before a Behaviour and rules section that follows it (in a document without requirements: at the end of
its Requirements section). The document's own IDs decide the form: `### REQ-CHK-004: <requirement title>` after
`REQ-CHK-001` to `REQ-CHK-003` (whatever their order), `### Requirement 4: …` after numbered ones. A document without
any follows the project's [writing standard](templates.md#writing-standard-for-requirements), a stable ID then taking a
prefix made from the document's title. The requirement comes with its user story's placeholders and an Acceptance
Criteria list holding one event-driven criterion; its title placeholder is selected, so typing replaces it. All of it
is in the document's language (`### Anforderung 4: …`, `#### Akzeptanzkriterien`).

## Requirement IDs

`requirements.md` names a requirement in one of two forms, side by side in one document too
([`requirement-ids.ts`](../../packages/spec-model/src/requirement-ids.ts), GRN-9):

| Form | Requirement | Its criteria |
|---|---|---|
| Numbered | `### Requirement 3: Payment confirmation` | `3.1`, `3.2`: numbered items, or written `- 3.1 …` |
| Stable | `### REQ-CHK-003: Payment confirmation` (also `Requirement REQ-CHK-003: …`) | `AC-CHK-003.1`, `AC-CHK-003.2`: numbered items, or written `- AC-CHK-003.1: …` (also `**AC-CHK-003.1:**`, `1. AC-CHK-003.1: …`) |

A stable ID's prefix is capital letters and digits, starting with a letter, and may carry a sub-feature's part
(`REQ-AUTH-PR-001`); IDs are kept in capitals, and a task citing `ac-chk-003.1` names `AC-CHK-003.1`. Either way an ID
is what is written, never a position: moving a requirement changes nothing that cites it. A criterion written with
another requirement's ID (`AC-CHK-002.1` under `REQ-CHK-003`, `2.1` under a stable one, or `AC-…` under a numbered one)
is `SPEC112`, and an ID written twice is `SPEC101`. Tasks (`_Requirements: AC-CHK-003.1_`), properties
(`_Validates: AC-CHK-003.1_`) and property test tags (`validates AC-CHK-003.1`) cite stable criteria like numbered ones,
and the traceability counts them the same way. A document whose sections follow the writing standard reads
**Terminology** as its glossary, and **Behaviour and rules** as a section of its own, not notes of the last requirement.

## What is checked

| Check | Documents | Codes | Severity |
|---|---|---|---|
| The spec grammar (`lintSpec`), over the spec's documents together | requirements or bugfix, design, tasks | `SPEC101` to `SPEC113`, `EARS001` to `EARS007`, `PBT1xx` | as `lintSpec` gives them |
| The desktop's EARS linter (`lintEarsRequirements`) | requirements | `EARS_FORM` (not in EARS form), `EARS_CASE` (keywords not in capitals) | error, warning |
| The desktop's requirements analysis (`analyzeRequirements`) | requirements | `ANALYZE_INCONSISTENCY`, `ANALYZE_AMBIGUITY`, `ANALYZE_MISSING_EDGE_CASE`, `ANALYZE_STRUCTURE` | as the analysis gives them |
| The bugfix sections (`validateBugfixMd`), on each section's heading | bugfix | `BUGFIX_MISSING`, `BUGFIX_EMPTY`, `BUGFIX_PLACEHOLDERS`, `BUGFIX_NO_STEPS`, `BUGFIX_NO_EARS`, `BUGFIX_INCOMPLETE` | as the validator gives them |
| The mapping of a spec that moves data (`checkMapping`; [moving data](data-migration.md#the-mapping)) | design | `MIGRATION_TARGET_TWICE`, `MIGRATION_NO_SOURCE`; `MIGRATION_UNDECIDED`, `MIGRATION_SHORTER_TYPE` | error; warning (info for a shorter type whose Wrong values are decided) |
| Its table of checks that must hold (`checkMigrationChecks`) | requirements | `MIGRATION_CHECK_DIFFERENCE`, `MIGRATION_CHECK_TWICE`, `MIGRATION_CHECKS_MANY` | error |
| Front matter that names a language the checks do not know ([below](#languages)) | requirements, bugfix | `SPEC_LANGUAGE_UNKNOWN` | warning |
| Template placeholders (`findTemplatePlaceholders`): `<trigger>`, `<state>`, `<unwanted condition>`, `<feature is included>`, `<system>`, `<response>`, `<role>`, `<capability>`, `<benefit>`, `<requirement title>` and those of the other languages (`<Auslöser>`, `<déclencheur>`), outside code spans and fences. The analysis (`hasPlaceholder`) also finds a part of a team's own template, but not the parts of a message that a criterion quotes (`"Order <number> sent"`) | every document | `SPEC_PLACEHOLDER` | info |
| Days and amounts that can be two (`twoWaysIn`, [below](#days-and-amounts-that-can-be-two)): `03/04/2027`, `1.500 EUR` | every document but a skill and an API contract | `SPEC_TWO_WAYS` | warning |
| A place that says one of two things which its source can mean (`valuesTaken`, [sources.md](sources.md#when-a-passage-can-be-read-in-two-ways)) | every document but a skill and an API contract | `SPEC_SOURCE_TWO_WAYS` | warning; error when a person said that the other one is meant |
| The project's terms (`findTermUses`, `termMeaningDifferences`, DSI-4, [terms.md](terms.md)): a word the list says not to use, and a word the document defines otherwise than the list | every document but a skill | `SPEC_TERM`, `SPEC_TERM_MEANING` | info |
| The company map (`findTermUses`, `mapMeaningDifferences`, USE-5, [terms.md](terms.md#when-a-requirement-says-something-else)), while it is on: a word it says not to use, and a sentence that says something else of a word or a number than the map | every document but a skill | `SPEC_MAP_TERM`, `SPEC_MAP_MEANING` | info, warning |
| Requirements without a source (TRC-7, [sources.md](sources.md#requirements-without-a-source)), only where the project's writing standard says **Every requirement needs a source** | requirements | `SPEC_NO_SOURCE` | warning |
| Quality targets without a proof (SCP-5, [quality-targets.md](quality-targets.md#proof)): neither an Active test case for the criterion nor `Measured by:` in its note | requirements, product | `SPEC_QUALITY_NO_PROOF` | info |
| A feature that uses AI (DSI-7, [ai-features.md](ai-features.md#what-the-checks-say)), only where the document has the section **AI behaviour** or a target for the answers: no target, no test set or one the project does not have, nothing about when a person takes over; nothing about a change of the model, a test set or a target with fewer than 50 cases, a target without a number of 100, a last run that misses it or was with another model; other things that are still open | requirements | `SPEC_AI_NO_TARGET`, `SPEC_AI_NO_TEST_SET`, `SPEC_AI_TEST_SET_UNKNOWN`, `SPEC_AI_NO_HANDOVER`; `SPEC_AI_NO_MODEL_RULE`, `SPEC_AI_SMALL_TEST_SET`, `SPEC_AI_TARGET_UNREADABLE`, `SPEC_AI_MISSED`, `SPEC_AI_OTHER_MODEL`; `SPEC_AI_PARTS_OPEN` | error; warning; info |
| The marks for variants (SCP-10, [variants.md](variants.md#checks)), where the project has a list of them: a variant it does not have, a value that is missing or there twice; a rule for nobody, a name without a value, a line that cannot be read | every document but a skill and an API contract | `SPEC_VARIANT_UNKNOWN`, `SPEC_VARIANT_VALUE`, `SPEC_VARIANT_VALUES`; `SPEC_VARIANT_NONE`, `SPEC_VARIANT_NAME`, `SPEC_VARIANT_UNREADABLE` | error; warning |
| Front matter: too large (over 16 KB) or complex (an alias expansion past 100) to edit | steering, product | `SPEC_FRONT_MATTER_COMPLEX` | warning |
| Front matter that is not valid YAML (the desktop reads it leniently) | steering, product | `SPEC_FRONT_MATTER_INVALID` | warning |
| A `fileMatch` document without a pattern, an `auto` one without a description, a name the desktop refuses | steering, product | `SPEC_FRONT_MATTER_PATTERNS`, `SPEC_FRONT_MATTER_DESCRIPTION`, `SPEC_FRONT_MATTER_NAME` | warning |
| An `inclusion` that is none of the four modes (the desktop reads it as `always`), on its line | steering, product | `SPEC_FRONT_MATTER_INCLUSION` | warning |
| An `always` or `fileMatch` document whose body is over 16,000 characters (a chat gets only the start) | steering, product | `SPEC_STEERING_CUT` | info |
| ART-23's credential check (`findSecretsInContent`), one warning a line, naming the rule and never the value | every document; the API only | `SPEC_SECRET` | warning |

Lines are 1-based in the document's Markdown. A result lists at most 1,000 findings (`omitted` counts the rest), in
document order. The analysis's own `ears` findings are the EARS linter's again, so only the linter's are listed.

A criterion is asked for what a test can measure: a vague word ("fast", "relevant", "where applicable", "as the person is used
to it"), a comparison without a number ("faster than the old one"), what nothing can prove ("never fail", "100% of the time"), a time without its unit ("within
5"), and what is still open ("TBD", "???"). The checks know a list of such words and no more: of bad sentences whose words are not on it, the
agent of [Analyze requirements](agent-jobs.md#analyze-requirements) finds what is missing. What stands in quotation marks or in code is a name, such as the button "Secure erase",
and is not judged; neither are "how many" and "that many", nor what a criterion names as its source
(`(Source: Fast search.pdf, Limits)`, or `Source: …` after its sentence).

A sentence that stands in many places is named once for each place, with the first one: below 30 requirements it gives 29 findings ("1.2 and
30.2 say the same thing"), not one for each two of them. The same holds for two limits, a contradiction, and two that overlap. With
[variants](variants.md) a further place is named when it adds a variant in which no earlier one holds. One criterion names at most 20
others for each of these.

A criterion that asks for two things is hard to test, so the analysis says to split it. A refusal and the message that says why
("refuse the pause and show that an end date is required") are one thing.

### Days and amounts that can be two

`03/04/2027` is 3 April in London and 4 March in Chicago. `1.500 EUR` in an English text is one and a half thousand euros to
somebody who wrote it in Berlin, and one euro fifty to somebody who builds from it in Dublin. Whoever builds takes one of the two and says
nothing, and the test that is made from the sentence agrees with them. So the check names both, and **Checks** has a button for each:
it suggests that reading in place of what stands there, written so that it can be one only ("3 April 2027", "1,500"). Somebody who may not
suggest changes sees the finding without the buttons. The rule is [`two-ways.ts`](../../packages/spec-model/src/two-ways.ts).

**What is found:**

- a day with slashes, its year at the end, and both numbers 12 or less: `03/04/2027`, `3/4/2027`, `03/04/27`. Without its year only where a
  word says that it is a day and one of its numbers starts with a zero: "from 01/04 on", "between 01/04 and 03/04". Both ends of a range,
  also with a hyphen: `03/04/2027-05/06/2027`. Days with points or hyphens, and those with the year
  first, are read in one way everywhere;
- an amount of one to three digits, one sign and three digits, with a unit behind or before it, also where only the number is bold. Where the sign is the one that stands before the
  parts in the language of the text, only when the last digit is a zero: nobody writes `1.500 EUR` for one euro fifty, but `1.549 EUR` is the price
  of a litre. Where it is the sign between the thousands, only when most of the text writes its parts with it: `1,500 kg` beside `12,50 EUR`.

**What settles it**, so that nothing is said:

- another day in the document that can be one only (`28/03/2027`), or whose day of the week stands beside it ("Saturday, 03/04/2027");
- the same day in words on its line: `3 April 2027 (03/04/2027)`;
- a sentence that says how days are written: `DD/MM/YYYY`;
- the language of the document. In German, French, Spanish, Italian, Dutch and Portuguese the day comes first. English says it only with its country
  in the front matter: `language: en-GB` or `language: en-US`;
- for amounts, others on the page that write their parts with the other sign: beside `12,50 EUR`, `1.500 EUR` is one thousand five hundred;
- for measures, other amounts on the page that are clear (`0.5 kg`). Money is found all the same: a page has several writers.

What is counted ("1.500 orders"), a percentage, versions, chapters and standards, addresses, links, code and what stands in quotation marks are
neither days nor amounts. One document lists at most 200.

Coding agents are told the same: `read_spec_document` says it on the first page (`twoWays`, [mcp.md](mcp.md)), and the brief of a work item has the
section **Ask before you build**. Both tell the agent not to choose: to ask, and where nobody can answer now, to say in its answer and in the
pull request which one it took. A value of a criterion that the rest of its specification settles is not in the brief.

Agents that write are told never to choose either ([`two-ways-rules.ts`](../../packages/spec-model/src/two-ways-rules.ts)): **Draft** and **Refine**,
Ask the agent with its helpers, and a long run, for a product with code and for a new one. Such a value is written with both readings
("3 April 2027 or 4 March 2027") and asked with what the agent has at that place: a flag at the line with an answer for each, a question of the
requirement, a comment on the passage, or a line under **Open**. The values in the instruction and in the passages that a draft is given are named in
its prompt, and [`read_knowledge_file`](mcp.md#read_knowledge_file) names those of each page in front of its text, unless the file settles them.

A day or an amount that is clear here can come from a source where it is not. That is found as well, and a person says which one is meant:
[sources.md](sources.md#when-a-passage-can-be-read-in-two-ways).

Kill switch: `specs.two_ways`.

### Languages

Acceptance criteria are read in English, German and French (LNG-3). One dictionary,
[`ears-languages.ts`](../../packages/spec-model/src/ears-languages.ts), holds an entry for each language: its keywords,
the six templates with an example each, the headings of the documents, and the words the analysis looks for (vague
words, edge cases, units of an amount). In German and French both linters use the same reader
([`ears-translated.ts`](../../packages/spec-model/src/ears-translated.ts)), so they never disagree; in English they do in
a few cases ([Two EARS linters](#two-ears-linters)).

| Pattern | English | German | French |
|---|---|---|---|
| Event-driven | `WHEN … THEN THE … SHALL …` | `WENN …, MUSS … …` (also `SOBALD`) | `QUAND …, … DOIT …` (also `LORSQUE`, `DÈS QUE`) |
| State-driven | `WHILE … THE … SHALL …` | `SOLANGE …, MUSS … …` (also `WÄHREND`) | `TANT QUE …, … DOIT …` (also `PENDANT QUE`) |
| Unwanted behaviour | `IF … THEN THE … SHALL …` | `FALLS …, DANN MUSS … …` | `SI …, ALORS … DOIT …` |
| Optional feature | `WHERE … THE … SHALL …` | `SOFERN …, MUSS … …` | `LÀ OÙ …, … DOIT …` |
| Always | `THE … SHALL …` | `… MUSS …` | `… DOIT …` |
| Must not | `SHALL NOT` | `DARF … NICHT`, `DARF … keine …` | `NE DOIT PAS` |

A requirements document or a bug report is read in one language, the first of these that is known:

1. the `language` of its front matter (`language: de`; a region, `de-AT`, and a name, `Deutsch`, are read too);
2. the language most of its criteria are written in;
3. the project's language ([Writing standard](templates.md#writing-standard-for-requirements));
4. English.

The section **Checks** shows it at its top, **Language of this document**. A person who may edit the document chooses another
there: it writes `language: fr` in the front matter (one edit of the shared document, so the others see it and Ctrl+Z
undoes it) and translates nothing. Others read "This document is checked in Deutsch.". The front matter itself cannot be
typed in, and only front matter with a `language` is front matter here: a requirements document that starts with a line of
dashes for another reason keeps it as text. In the desktop app the language is read the same way, and the patterns its
Requirements check shows are those of the document's language.

`# Anforderungsdokument`, `### Anforderung 3: …`, `#### Akzeptanzkriterien` and their French forms are read like the
English headings, also in a document of another language, so an import or a paste keeps its requirements and IDs. IDs
(`3.1`, `REQ-CHK-003`, `C1`) are the same in every language. The rules of a [feature document](features.md) are found below
`## Anforderungen` and `## Verhalten und Regeln`, and the French headings, in the same way.

A document may hold criteria of more than one language. Each is read in its own, so the traceability and the tasks keep
them, and `EARS007` names the lines that are not in the document's language, once for each requirement and language.
The form of those lines is not judged.

Keywords and headings may be written with or without accents on capitals (`A` for `À`), with `ß`, `ẞ` or `SS`, in
composed or decomposed letters, with soft hyphens and no-break spaces, and in bold. Keywords in small letters are read
and named by the check on capitals. The French `le SI` (an information system) is not read as the keyword `SI`.

A check that a language has no words for is left out, never run with English words. The result names them
(`languages[].unavailable`), and the report says it: "3 checks are not available for French yet: …". Today German and
French have every check. To add a language, add its entry: the tests in
[`ears-languages.test.ts`](../../packages/spec-model/src/__tests__/ears-languages.test.ts) fail while a key is missing,
and each language has 60 criteria both linters must read alike and 20 sentences they must refuse.

**The agent** (LNG-3) is told the language when it is not English: Draft, Refine, Ask agent and Analyze requirements get
the headings and patterns of the document's language, and write in it also when the sources, the code or the instruction
are in English. A design or a task list follows its spec's requirements. The front matter is never the agent's to change:
an answer without it, or with another language, leaves the document's as it is. In Ask the agent and the built-in skills,
a new document is in the project's language and a change to a document is in that document's. The drift check of a pull
request writes a section of a German or French document in its language. In a project in English none
of this is in a prompt.

The sentences of the findings are in English; the words they quote (`MUSS`, `DARF NICHT`, the suggested form) are the
document's.

## Traceability

At the end of the section **Checks** of a spec's document, **Traceability** says how many of the spec's acceptance criteria a
task covers ("12 of 14 criteria covered"): a criterion is covered when a task of `tasks.md` names it in its
`_Requirements:_` line (`2.3`, or `auth:2.3` with the spec's name). The criteria no task names are listed with
`SPEC104`, the same finding the grammar gives them; in `requirements.md` choosing one selects it. The covered ones are
listed under **Covered**, each with its tasks and their state (not started, in progress, done). A bugfix spec's
current behaviour (`C1`, …) is not something to cover; its expected and unchanged behaviour (`E1`, `U1`, …) are. A requirement
that is [not now](scope.md) needs no task either: its criteria are listed apart. While `tasks.md` has no tasks, nothing is
reported as uncovered. It comes from the same run as the findings
(`traceSpec` in [`packages/spec-model/src/traceability.ts`](../../packages/spec-model/src/traceability.ts)), so it
follows typing in either document. SPC-10's work items join each task once they exist.

### Two EARS linters

The desktop has two EARS linters: its EARS panel uses `lintEarsRequirements`, the agent's checkpoint uses the
grammar's `lintEars`. They do not always agree (FND-06 step 7 asks the owner which is the reference), so the checks
show both findings, each with its code. `packages/spec-editor/src/__tests__/checks-corpus.test.ts` lists where they
disagree on SPC-15's corpus, so the decision can be made with the cases in front of it.

## Design against requirements

The checks above read the form of each document; none of them reads whether a design still says what its requirements
ask. That is the agent's (SYNC-2, the built-in skill [Requirements and design in step](skills.md#requirements-and-design-in-step)):
it compares a design with the requirements criterion by criterion, so the team sees where the two disagree before the code is
written or reviewed. What contradicts becomes a [difference](drift-checks.md#differences) that waits for a person, with a mark in
both documents; the rest are comments on the design. It never edits either document.

| Disagreement | What the team gets | Where |
|---|---|---|
| The design **contradicts** a criterion: another number, limit, duration, role, order or result | A difference: the question, and what each document says. While differences are turned off, a comment that starts `**Contradicts criterion 1.2:**` with the criterion quoted | A mark on the passage of the requirements and on the design's |
| A requirement is **not designed**: nothing in the design meets it | A comment that starts `**Not designed: requirement 3**`, with its user story or criteria quoted | On the whole design, one for each requirement |
| The design **goes beyond** the requirements without saying why | A comment that starts `**Goes beyond requirement 1:**`, with that requirement quoted | On the design's passage |

Each comment then says what the design says instead and what would bring the two in step (change the design, or the
requirement if the design is what the team wants). A spec's sides are its requirements (or bug report) and its
design; a feature document's are the designs of the specs that change it and the system design documents it names; a
system design document's are the feature documents it links to or that link to it. With no design, or no requirement
yet, it says so and comments nothing. At most 20 comments a run.

- **On a design, by hand**: **Check design against requirements** in the menu of a spec's design or a system design
  document (SYNC-2.2) opens the agent drawer on a new chat with "Check this design against the requirements and comment
  wherever they disagree." and the project's copy of the skill chosen; nothing is sent until you send it, and you may
  add what to look at first. It shows for the project's Commenters and up (a Viewer may not comment), not on a
  document only shared with you, while Ask the agent, the agent's writes and skills are on (`specs.agent_chat`,
  `specs.agent_writes`, `specs.agent_chat_skills`). A project without its copy of the skill gets the request alone;
  **Add built-in skill** on the Skills page brings it back.
- **By itself, on every edit**: the Recommended automation **Requirements and design in step** on the Automations page
  ([automations.md](automations.md#requirements-and-design-in-step-sync-22)) runs the same check when a spec's
  requirements, bugfix or design document, or a feature document, was edited and then left alone for 10 minutes.
- **Never twice while a thread is open**: the agent reads the design's open threads first and does not raise a
  disagreement one of them already raises, whoever started it. The server holds the same line: a comment that starts
  with the same kind and the same requirement or criterion number as a comment of an open thread on the same passage
  (or, for a requirement that is not designed, on the whole design) is not written, and the agent is answered with
  that thread (`existing`). Once a person resolves the thread, the next run may raise the disagreement again, in a new
  thread. A comment of another kind or number on the same passage is written.

## Alerts beside a page

The panel beside a document says at its top what somebody has to look at on this page (PGE-6). Each alert is a card
with one sentence and one button that does it, or leads to the exact place. The heaviest two are shown, **N more** opens the others. While
the agent works in the chat they fold to one line; a card that stops the person, such as a comment that is not sent, stays. Over the
**Comments** tab there is no card for the open flags, because the list itself ends with **Start**.

| Alert, the heaviest first | It is there when | Its button |
|---|---|---|
| **Code and requirement differ** (or design, or this page) | a [difference](drift-checks.md#differences) between the code and a passage of this page waits for a decision | **Decide** opens the question beside the text |
| **This page and another one differ** | the same between two documents | **Decide** |
| **N places still say "14 days"** | a rule of this feature was changed to another value since its code was read ("21 days"), and other places still say the old one: a rule of the same feature, its design, or a rule of another feature that rests on the same lines of code. It goes when they say something else, or when code is named for the new words | **Let the agent suggest the changes** opens the agent with the rule, both values and the places; nothing changes before somebody accepts it. Who may not suggest gets **Look at the first**. [The list of the places that still have the old value](value-changes.md) opens beside the page as soon as the rule changes |
| **N open flags on this page** | open [comments that say what is wrong](comments.md#the-kind-of-a-comment) and can be gone through | **Go through them with me** begins with the first question ([one at a time](comments.md#go-through-them-one-question-at-a-time)) |
| **N criteria have no test** | the requirements are agreed, are being built, or have an active test case already, and no active test case checks these criteria. A requirement that is "not now" is left out | **Draft the tests** opens the agent with the request filled in; nothing is sent |
| **A source of this page has changed** | what a requirement rests on changed, and nobody looked at it ([sources](sources.md)) | **Read what changed** opens the sources to check of this page |
| **N sources changed** | a page, a phase or a decision that this [one-page summary](one-page-summary.md) rests on is another one now, or is gone | **Bring it up to date** lets the agent suggest what is different |
| **The design is out of date** | the requirements of the spec say something else than when the design was last written or approved; or finished specs changed the feature or the part since that its design is about; or, while nothing of a feature is built, its page has [another rule than when its design was written](features.md#how-a-feature-works-inside). A changed value that was only put into the design ([value-changes.md](value-changes.md)) does not take the card away while something else in the requirements is newer than the design | **Read what changed** shows the requirements then and now beside each other; **Bring it up to date** lets the agent suggest the changes |
| **N work items were begun with other words** | work items of the spec that somebody began, or finished, name requirements that [say something else since](work-items.md#when-a-requirement-changes) | **Open SHOP-4**, or **See the items** for the list of them; there **It still fits** or a new state settles each |
| **Ready for approval** | the page of the spec's step of now is written, nobody changed it for 10 minutes, nothing above is open on it, no suggestion waits in it, and nobody was asked. Cases without an answer keep it from nothing: the card says how many there are | **Approve** for whoever may approve it, **Ask for approval** for everybody else |

**Nothing is worked out for an alert**, and no model is asked: each is read from what is stored, so it is gone when its cause is. When one
kind cannot be read, the others are there, and a line says that some of it could not be read, with **Try again**. Nobody is told that a page
is fine because the reading failed.

**Not now** asks why:

- **I will do it later** and **It is not my part** hide it for you, for 14 days.
- **It is not a problem** hides it for everybody and without an end when you may edit the page, and for you, for 14 days, when you may not.

Something new brings it back at once: another difference, another flag, another criterion without a test. The **History** tab keeps what was
put aside: who, why and when, and **Show again**. What is hidden for everybody stands in the [audit log](../cloud/audit-log.md) too.

**Who sees what.** Everybody with a role on the project sees the alerts of a page; a guest, or somebody who only got a link to the page, does
not. Whoever may do nothing about one, such as a Viewer, has **Tell the person who looks after it**: that person gets a notification, once
until something new comes to the alert, and where nobody looks after the page the Owners and Admins of the project get it. Somebody with
[a part of the project](areas.md) does not read the question of a difference on the card, because it may quote another page, and is told
no name.

The same alerts stand in **[Waits for you](getting-started.md#waits-for-you)** of whoever looks after the page, in the same order; the one about work items only
once the requirements are approved again, or were left alone for ten minutes, and not for items that the person builds themselves: those are lines of their own. The API is
`GET /api/v1/orgs/:orgId/documents/:documentId/alerts`, with `PUT …/:kind` for **Not now** and **Show again**, and `POST …/:kind/tell`.

## Is it complete?

When an agent has written requirements, a second agent looks whether something is missing, and the gaps are filled before a person reads the page (DPH-5).

**When.** By itself after an answer of the agent that made a new page with requirements, after each area of a long run, and after everything else that an
agent suggested in a page of requirements: a draft, a change from the chat, what a meeting decided. What comes together is looked at together, also when somebody accepts it at once. A person can
have a page looked at with **Fill the 3 gaps** (as many as are open) under "Is it complete?" in the Agent panel. An answer that somebody stopped is not looked at.

**What.** Two readers go over the page, beside each other:

1. The first goes through each requirement with the [cases of the project](templates.md) and says of each case where it is answered, that it is not
   needed and why, or that nothing answers it. It never sees what the writing agent thought. Where the words of the requirement bring
   a case up, its "answered" or "not needed" is then asked about once more: a sentence that is about something else does not answer a case. What does not hold is
   a gap for the writing agent, and so is an answer to **Each field and button**, **Dates and languages**, **Done twice** or **Two people at once** whose
   sentence has no word of it, also when both looks take it for one ("shows the price before the member confirms" names no field and no button). When that one finds the case answered or not needed too, two of three say so and it is settled.
2. The second holds the page beside what it was made from (the files, the pages, the code and the chat that the answer read), and says what a source
   says and the page leaves out, what the two say differently, what stands twice, and what is so unclear that nobody can test it.
   What people of the project decided under [Open points](open-points.md) is one of these sources, and it holds where a document says something else. So does
   what a person answered in Get started, for a product without code, and what people decided at the comments of the page: its text was kept, a change was
   accepted, or a finding was called not a problem. Neither is asked again in other words. A comment that was only closed decides nothing.
   It also gets the requirements of up to six **other pages of the product** that touch this one: those that name it or that it names, and in a long run those at the
   same place of the tree. Several agents write these at the same time, so one page says "every invoice goes on at once" and another one "the second of two equal
   invoices waits". What cannot both hold in one moment is a finding with the words of both; a rule of another page is never missing here.

The writing agent then closes what they found, with a new criterion, with the words of the page that say it already, or with the reason why none is needed, and
the first reader looks again at what is new. A rule of the page that holds for everything ("of two changes the first is saved") answers its case for each requirement.
That happens three times at most.

Last, on a page of a feature that is still a card, the agent holds each criterion that names a source against all sources once more. A writer goes one step further than the
source in about one of five without saying so: the brief says "reminded after three working days", and the criterion says from which day they count. Such a criterion
stays as it is and keeps its source, and is marked as **concluded**, with what the sources say and what they leave open. So a person sees what is still theirs to decide. A
criterion that this check wrote because it follows from another one of the page says that too. What a person decided is not looked at.

**What becomes of it.**

- On a card of the chat the new criteria stand in the text of the page. In a document they are suggestions; nothing that a person wrote is changed.
- What no source answers is an **open question** under its requirement, with up to three ready answers and who might know. One question stands for several
  cases only when whoever answers it has to say what happens in each of them. An answer writes its criterion
  as a suggestion. Nobody is told of a question until a person asks somebody. The questions that stand open in the document already, such as those of
  [a draft](agent-jobs.md#a-person-always-decides), are read first and not asked again; so are those that the agent asked with a new page that nobody took over
  yet. In the list of cases, a case that such a question asks leads to its comment. The same question that comes up at several requirements is one question. One that the page asks in a flag of its own is not
  shown beside it a second time.
- A reason, a question or a comment of the second agent names what you see on the page: `AC-TIN-001.7`, the title of a requirement, the name of a source.
- When the two agents do not agree, the question says what each of them thinks.
- After an answer with one page or two, nobody is asked about another part of the product: what the page itself says is
  not part of it, or a step before or after its requirements. That has its turn with the page about it.
- Of a run that writes a whole product, what the sources leave open comes up on one page: each page has a check of its own, so the first of
  them says for every note which page of the tree settles it, and the others wait for that and take only their own. A note about a feature that a
  person left out of the tree comes up nowhere. Without that answer each check takes all notes, as before.
- What only a person can settle (a sentence that contradicts its source, a rule that stands twice) is a comment with the words of both. It stands at
  the sentence that it is about; two sources that differ stand at the heading of the requirement. Two sources that differ are no comment when a person
  decided since which one holds: the page then says what was decided.
- The cases of the requirement are kept in its [list of cases](templates.md). What a person decided there stays, and is never asked again.

**Where you see it.**

- **Under the answer** in the chat, in one line: how many requirements the second agent looks at, with **Stop**; then what it added, how many questions are
  left with **Show the questions**, what it cost, and **Go on** where it ended early.
- **Beside a page**, at the top of the Agent panel: "Is it complete?", with a line for each case (answered by 9 of 12 requirements), **Fill the 3 gaps**, and
  **Show what is open**.
- **Under the requirement**, in a box: "Open question.", what nobody says, and a button for each answer. **Ask …** asks the person who might know in a comment.
  **Something else …** opens the comment, for an answer in your own words. When somebody changed the line, the answers go and the question stays. A page with
  very many flags has them folded, with one press to open all.
- **In the list of the pages that the agent wrote** ([Take over](ask-the-agent.md#take-over-what-the-agent-wrote)): what the check left open is a flag of
  its page.

**How long and how much.** It is one agent job on the project's quick model. It has the limits of all agent jobs, and one of its own: 60 % of what the
writing cost, or US$0.10 for each requirement where that is not known, but at least US$0.30. In a long run it is paid from the budget of the run, and may take what its
requirements usually cost with the model of the run, also when that is more than one agent job may cost. When what works in the run holds the rest of the budget,
the check waits until some of it ended, and the run doesn't end before it: only when nothing works any more and less than US$0.05 is left it says that the budget is
used up. The answer says what it did and what it cost, and has a **Stop**. What was filled until then stays; the pages are always whole. It has ten minutes. The time in
which it waits for a free place on the machine of the workspace, because the agents of a long run write there, does not count, up to 20 minutes. A check that ended early,
for example because the day's limit was reached or its time was over, says why, and what it did not look at, and the gaps that it did not come to, can be looked at later. Until then each page that it did not reach has a flag for it in the list of the pages, also
when the check never began because the budget of a run was used up, and [the report](recovery-runs.md#the-report) names these pages under **What is missing**.

When the server that works on a check is killed, another one goes on with it after about two minutes, from the last step that was kept: nothing is written twice,
and at most one step is paid for again.

**Who.** A page is looked at for the person whose agent wrote it. Somebody who has only a part of the project, or a guest, gets no check: a second reader would
need sources that they may not see. They see what a check of somebody else found in the pages that they may open.

`GET` and `POST /api/v1/orgs/:orgId/spec-documents/:documentId/depth-check` read how complete a page is and begin a check;
`GET /api/v1/orgs/:orgId/spec-depth-checks/:checkId` reads one with its questions, and `…/stop` and `…/again` (signed in, not with a token) end it and go on
with it. The tables are `depth_checks` and `depth_check_requirements`.

## The API

`GET /api/v1/orgs/:orgId/specs/:specId/checks` (`specs.checks.get`) checks a spec's documents;
`GET /api/v1/orgs/:orgId/documents/:documentId/checks` (`specs.document.checks`) checks a product or steering document
(or, for a spec's document, its spec). Both need `specs.document.read`, answer 404 for another organisation's ids, and
allow 60 calls a minute a person. The answer is `{ documents, findings, omitted, diagnostics, earsIssues, analysis,
bugfix }`: the documents at the revisions checked, the findings above, and each check's own result. Results are kept
per set of document revisions, findings only. A run longer than 2 s is stopped and answers 503 `unavailable` with
`Retry-After: 5`; the alert `SpecsChecksStopped` and [its runbook](../runbooks/specs-checks-stopped.md) cover it. See
the "Checks" part of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#product-and-steering-documents).

`GET /api/v1/orgs/:orgId/specs/:specId/traceability` (`specs.traceability.get`, the same rights and limit) answers
the same run's traceability: `{ documents, hasCriteria, total, covered, tasks, criteria, omitted }`, each criterion
with its file, line and the tasks that name it (id, title, state, line). It shares the checks' cache, so after the
checks of a revision it costs no run.
