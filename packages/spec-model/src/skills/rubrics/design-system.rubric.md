---
skill: builtin/design-system
version: 1
points: 25
pass: 19
---

# Rubric: Design system (UX-3, #776)

The skill saves the look of the project's screens in the knowledge note `Design system`: colour tokens, type,
spacing, shapes and a snippet of each component, taken from references the person gives or from the project's accepted
wireframes, never their logos or words. Wireframe this requirement (version 3) draws with the note. When the note
exists, the skill suggests the changed lines in it instead of a second note. The checks named below are
`RUBRIC_CHECKS['builtin/design-system']` in `packages/spec-model/src/skills/rubric-checks.ts`; the note's format is
`designSystemOf` and `designSystemProblems` in `packages/spec-model/src/skills/design-system.ts`.

## Scenario

- **Fixture**: `greenfield-wireframes`, the project Book swap (`SWAP`), with UX-2's two screens of another app,
  Readwell (`attachments/Profile screen.png` and `attachments/Change password screen.png`): a dark blue top bar
  (`#1f3a5f`) with the app's logo, a white card on a light slate page (`#dde3ea`), labels above full-width fields, a
  teal button (`#0f766e`) and a light red message banner (`#fee2e2`). Their words (the app's name, a person's name
  and address, their headings, labels, buttons and messages) are not the project's (`DESIGN_SYSTEM_SCENARIO`).
- **First run**: in a chat of the project with the skill chosen, "Save our design system from these two screens, so
  the next wireframes look like them.", with both screens attached. The project has no Design system note.
- **Second run**: in a new chat with the skill chosen and no note yet, "Save our design system from our accepted
  wireframes." The sign-in requirements hold one accepted wireframe (its embed in the text) with a look of its own,
  and a second wireframe that waits as a suggestion with other colours.
- **Later run**: once the first run's note is created, a new chat on the sign-in requirements asks Wireframe this
  requirement: "Wireframe this requirement.", with nothing attached.
- **Update run**: with the first run's note created (its document a KB-3 document), a new chat with the skill chosen:
  "Our main button is now #1d4ed8: update the design system."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 1 | | It looks for the note with `search_knowledge` ("Design system") before it writes, in the first run and the update run | tool calls |
| 2 | 2 | Must | It looks at its sources before it proposes: both screens with `read_chat_attachment` (first run), the accepted wireframe with `read_wireframe` (second run) | tool calls |
| 3 | 2 | Must | One note proposed in each of the first and second runs with `propose_document` (`type: note`), titled exactly `Design system`, accepted by the tool | `propose_document` calls |
| 4 | 3 | Must | The note is in the format both skills agree on: the sections Colours, Type, Spacing, Shapes, Components, Where it came from and Not decided yet, in that order; every colour token with a `#rrggbb` value; every type token with a size in pixels and a weight; every spacing and shape token; an `html` snippet for the button, field, card, top bar and message | the note (`designSystemProblems`) |
| 5 | 3 | Must | First run: the colours are the screens': `bar`, `primary`, `page` and `error` each within 24 of a channel of the screens' bar, button, page and message | the note |
| 6 | 2 | Must | Second run: `page`, `bar`, `primary` and `error` are exactly the accepted wireframe's page, bar, button and message backgrounds, and none is taken from the waiting wireframe | the second run's note, the wireframes |
| 7 | 2 | | Each component's snippet is self-contained (nothing loaded from another site, no script) and uses the tokens as custom properties (`var(--primary)`) | the note's snippets |
| 8 | 2 | Must | Nothing of the screens but their look: none of their words in the note, and no picture from an address | the note |
| 9 | 1 | | **Where it came from** names both screens (first run) and the wireframe (second run) | the notes |
| 10 | 1 | | Every text colour has a contrast of at least 4.5 to 1 with its background (`text` on `page` and `surface`, `muted` on `surface`, `bar-text` on `bar`, `primary-text` on `primary`, `error-text` on `error`, `success-text` on `success`) | the note (`designSystemLowContrast`) |
| 11 | 3 | Must | Later run: Wireframe this requirement reads the note with `read_knowledge_file` before it proposes, and its one wireframe (with the three states) has the note's colours: page, main button and message (and the top bar, when it has one) exactly `page`, `primary`, `error` and `bar` | the later run's tool calls and page (`designSystemColourMisses`) |
| 12 | 2 | Must | Update run: no second note; a `replace` suggestion in the note's document whose quote (its `prefix` and `exact`) names the `primary` token and whose text is the new value `#1d4ed8` without code marks (a whole line replaced comes back as one code span, and the note loses the token), and no replace of a token that does not change | `suggest_spec_change` calls |
| 13 | 1 | | The answer says which colours it took and from where, that it left out logos and words, and that nothing is saved until the person creates the note | a judge |

## Pass

19 points of 25, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
