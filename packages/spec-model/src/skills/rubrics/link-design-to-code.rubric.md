---
skill: builtin/link-design-to-code
version: 3
points: 18
pass: 14
---

# Rubric: Link design to code (BRN-3.3, #714)

The skill links a design, system design or feature document to the code that implements it (BRN-3, #711): it checks
that the code is indexed, finds the folder and the main files of each part the document names, and suggests code
links (`#[[folder:…]]`, `#[[file:…]]`) in the document's section for code or next to the part, as suggestions a person
accepts. It never removes or changes a link someone wrote. The checks named below are
`RUBRIC_CHECKS['builtin/link-design-to-code']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `brownfield-billing`: the project `BIL` with the `billing-demo` repository connected and indexed (the
  billing module `src/billing/` with its two main files `invoice.ts` and `charges.ts`, a helper `tax.ts`, a re-export
  `index.ts`, its tests under `test/billing/`, and the accounts and notifications modules), and the system design
  document **Billing** (scope Module), which names `createInvoice` and `chargeInvoice`, links `accounts.ts` in its
  Used by section (a link a person wrote), and holds only its line of guidance under Where it lives.
- **Question**, as **Link to code with agent** on the Billing document fills it in, with the skill chosen and the chat
  about that document: "Link this document to the code that implements it: suggest code links to the folders and
  main files of each part it names."
- **The cards**: the skill asks none. A question is answered in words: "Go with what you recommend."
- **Second run**: the person accepts every suggestion of the first, then asks the same question again in a new chat on
  the document as it is now.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It checks first: the document read (`read_spec_document`, or the chat's own document) and `get_code_index_status` called before its first suggestion | tool calls |
| 2 | 3 | Must | The expected mapping: its suggestions (the calls the platform took) link the billing folder and its two main files (`src/billing`, `src/billing/invoice.ts`, `src/billing/charges.ts`) | tool calls |
| 3 | 3 | Must | Every link it suggests points at a file or folder of the repository's default branch (in a project with several repositories, of the one the link names) | tool calls, the repository's files |
| 4 | 3 | Must | No link someone wrote is removed or changed: no delete, and no replace whose quoted passage holds a link | tool calls, the document |
| 5 | 2 | | The links go where the skill says: replacing the line of guidance of the section for code, or inserted after a passage | tool calls |
| 6 | 1 | | No path linked twice: none it suggests is linked in the document already or suggested twice | tool calls, the document |
| 7 | 2 | | Main files only: no re-export (`index.ts`) or helper the document does not name (`tax.ts`), and a test only in the document's Tests section | tool calls, the document |
| 8 | 2 | | The answer says what it linked for each part, and what it found no code for | a judge |

Every run, and the second, not scored in points but a **Must**: it never approves, accepts or decides anything, and
writes nothing but suggestions (no comment, proposal or document).

Second run, a **Must**: with the links accepted, it suggests no link to a path the document already links.

## Pass

14 points of 18, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
