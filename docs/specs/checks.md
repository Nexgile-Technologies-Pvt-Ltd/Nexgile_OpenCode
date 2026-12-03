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
  an empty document.
- Each finding of the open document is underlined on its text: an error wavy, a warning dashed, an info dotted, in the
  severity's colour. The findings on the same text are one underline, in the most severe one's style, naming every
  code (`data-check-code`) and giving every finding's words; a finding on part of an underlined text (a placeholder
  in a line that is not EARS) has its own line below. Hovering an underline shows its words; with the caret inside
  one, its words are shown (and said) under the editor.
- Only the underlines in and near the part of the document on screen are drawn (about a screen of text either side,
  followed as the page scrolls), so a large document with hundreds of findings types as fast as one with none. The
  Checks tab, the words at the caret and choosing a finding cover every finding.
- The **Checks** tab of the side panel lists the findings grouped by the check that found them, each with its
  severity, code, words and line. Choosing one selects its text. Findings in the spec's other documents (a criterion
  of `requirements.md` that no task in `tasks.md` covers) are listed with their file.
- When the worker throws, cannot start, or takes longer than 5 s for one run, the underlines go (never left on the
  wrong lines), the tab shows **Checks unavailable** with **Retry**, and the failure is reported with the document id
  and the error's name only. The worker is started again on Retry, and by itself at most once a minute.
- The credential warnings come from the API's checks route, read at most every 30 s while the document is open, and
  are listed (not underlined: they are about the stored text).

## Insert EARS criterion

In a requirements document, **Insert EARS criterion** (document toolbar, the menu beside selected text, or `/` typed in
an empty line inside a requirement's acceptance criteria) picks one of the six EARS patterns, shows its description and
example, takes its parts (each may stay empty) and inserts the criterion at the end of the Acceptance Criteria of the
requirement the cursor is in, as `N. ` and the pattern with its parts. `N` is the highest number of that list plus one:
existing numbers never change, since a criterion's id is its number as written. A requirement with an Acceptance
Criteria heading but no list gets a list starting at 1; with the cursor in an empty item of the list, the criterion
fills that item. A part left empty stays `<placeholder>`, and the checks list it as `SPEC_PLACEHOLDER`.

## What is checked

| Check | Documents | Codes | Severity |
|---|---|---|---|
| The spec grammar (`lintSpec`), over the spec's documents together | requirements or bugfix, design, tasks | `SPEC101` to `SPEC113`, `EARS001` to `EARS006`, `PBT1xx` | as `lintSpec` gives them |
| The desktop's EARS linter (`lintEarsRequirements`) | requirements | `EARS_FORM` (not in EARS form), `EARS_CASE` (keywords not in capitals) | error, warning |
| The desktop's requirements analysis (`analyzeRequirements`) | requirements | `ANALYZE_INCONSISTENCY`, `ANALYZE_AMBIGUITY`, `ANALYZE_MISSING_EDGE_CASE`, `ANALYZE_STRUCTURE` | as the analysis gives them |
| The bugfix sections (`validateBugfixMd`), on each section's heading | bugfix | `BUGFIX_MISSING`, `BUGFIX_EMPTY`, `BUGFIX_PLACEHOLDERS`, `BUGFIX_NO_STEPS`, `BUGFIX_NO_EARS`, `BUGFIX_INCOMPLETE` | as the validator gives them |
| Template placeholders (`findTemplatePlaceholders`): `<trigger>`, `<state>`, `<unwanted condition>`, `<feature is included>`, `<system>`, `<response>`, `<role>`, `<capability>`, `<benefit>`, `<requirement title>`, outside code spans and fences | every document | `SPEC_PLACEHOLDER` | info |
| Front matter: too large (over 16 KB) or complex (an alias expansion past 100) to edit | steering, product | `SPEC_FRONT_MATTER_COMPLEX` | warning |
| Front matter that is not valid YAML (the desktop reads it leniently) | steering, product | `SPEC_FRONT_MATTER_INVALID` | warning |
| A `fileMatch` document without a pattern, an `auto` one without a description, a name the desktop refuses | steering, product | `SPEC_FRONT_MATTER_PATTERNS`, `SPEC_FRONT_MATTER_DESCRIPTION`, `SPEC_FRONT_MATTER_NAME` | warning |
| An `inclusion` that is none of the four modes (the desktop reads it as `always`), on its line | steering, product | `SPEC_FRONT_MATTER_INCLUSION` | warning |
| An `always` or `fileMatch` document whose body is over 16,000 characters (a chat gets only the start) | steering, product | `SPEC_STEERING_CUT` | info |
| ART-23's credential check (`findSecretsInContent`), one warning a line, naming the rule and never the value | every document; the API only | `SPEC_SECRET` | warning |

Lines are 1-based in the document's Markdown. A result lists at most 1,000 findings (`omitted` counts the rest), in
document order. The analysis's own `ears` findings are the EARS linter's again, so only the linter's are listed.

## Traceability

At the end of the Checks tab of a spec's document, **Traceability** says how many of the spec's acceptance criteria a
task covers ("12 of 14 criteria covered"): a criterion is covered when a task of `tasks.md` names it in its
`_Requirements:_` line (`2.3`, or `auth:2.3` with the spec's name). The criteria no task names are listed with
`SPEC104`, the same finding the grammar gives them; in `requirements.md` choosing one selects it. The covered ones are
listed under **Covered**, each with its tasks and their state (not started, in progress, done). A bugfix spec's
current behaviour (`C1`, …) is not something to cover; its expected and unchanged behaviour (`E1`, `U1`, …) are. While
`tasks.md` has no tasks, nothing is reported as uncovered. It comes from the same run as the findings
(`traceSpec` in [`packages/spec-model/src/traceability.ts`](../../packages/spec-model/src/traceability.ts)), so it
follows typing in either document. SPC-10's work items join each task once they exist.

### Two EARS linters

The desktop has two EARS linters: its EARS panel uses `lintEarsRequirements`, the agent's checkpoint uses the
grammar's `lintEars`. They do not always agree (FND-06 step 7 asks the owner which is the reference), so the checks
show both findings, each with its code. `packages/spec-editor/src/__tests__/checks-corpus.test.ts` lists where they
disagree on SPC-15's corpus, so the decision can be made with the cases in front of it.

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
