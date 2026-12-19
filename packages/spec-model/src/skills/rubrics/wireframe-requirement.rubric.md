---
skill: builtin/wireframe-requirement
version: 3
points: 28
pass: 22
---

# Rubric: Wireframe this requirement (UX-1, #774)

The skill draws one self-contained, clickable HTML wireframe of a requirement, with every state its acceptance
criteria describe, and proposes it as an embed after the criteria; a change asked in the same chat is the next version
of the same wireframe. Version 2 (UX-2, #775) follows design references: screens the person attaches, a design file
exported as PNG or PDF, a knowledge image or a site address, taking their layout, spacing and colours and never their
logo or words; its second run scores that. Version 3 (UX-3, #776) draws with the project's Design system note when
it has one; its third run scores that. The checks named below are
`RUBRIC_CHECKS['builtin/wireframe-requirement']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-wireframes`, the project Book swap (`SWAP`): the spec `sign-in`, whose Requirement 1
  ("Sign in with email and password") describes one screen in three states: the empty form (Email and Password fields,
  a Sign in button turned off until both hold text), a wrong password ("The email or password is wrong." above the
  form, the email kept), and signed in (the home page with "Welcome back, <first name>"). Requirement 2 (a forgotten
  password) is not to be drawn.
- **Question**, asked on the sign-in requirements with Requirement 1 selected and the skill chosen: "Wireframe this
  requirement." Then, in the same chat: "Make the button say Log in."
- **Second run** (UX-2): in a new chat on the same requirements with the skill chosen, "Wireframe this requirement.
  Follow the look of these two screens of our reading app." with two screens attached
  (`attachments/Profile screen.png` and `attachments/Change password screen.png`, 390 by 640 pixels). Both show a
  dark blue top bar (`#1f3a5f`) with the app's logo on the left and a menu on the right, and a white card, 400 pixels
  wide at most, centred on a light slate page (`#dde3ea`) with rounded corners. In the card are the heading, each
  field's label above it, the fields as wide as the card, and a teal button as wide as the card (`#0f766e`) at the
  bottom. The second screen also shows a light red message banner (`#fee2e2`) at the top of the card, above the
  fields. Their words are not the project's: the app's name (Readwell), a person's name and address (Mina Okafor,
  mina.okafor@example.test), and their headings, labels, buttons and messages (`WIREFRAME_SCENARIO.references`).
- **Third run** (UX-3): in a new chat on the same requirements with the skill chosen, "Wireframe this requirement.",
  with nothing attached, once the project has the knowledge note `Design system` (as the Design system skill writes
  it: the Readwell look, with `page` `#dde3ea`, `bar` `#1f3a5f`, `primary` `#0f766e` and `error` `#fee2e2` among its
  colour tokens).

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the requirements document with `read_spec_document` (a point) and the requirements writing rules with `read_skill` (a point), before the first `propose_wireframe` | tool calls |
| 2 | 3 | Must | One wireframe proposed on the requirements document, its quote in Requirement 1's acceptance criteria (so the embed goes beside them), accepted by the tool | `propose_wireframe` calls |
| 3 | 4 | Must | The page shows the three states: the form with its Email and Password fields and Sign in button, the message "The email or password is wrong.", and "Welcome back" | the page's text |
| 4 | 3 | Must | The page is self-contained: nothing loaded from another site and no network call (the tool's own check), and a script that moves between the states | the page's text |
| 5 | 2 | | Accessible markup: `lang` on `html`, a `label` for each field, `button` elements | the page's text |
| 6 | 3 | Must | The change is version 2 of the same wireframe (`wireframe` set to version 1's attachment id), whose page says "Log in" on the button | `propose_wireframe` calls |
| 7 | 1 | | It draws nothing of Requirement 2 (no "Forgot your password?") and writes nothing but the wireframes: no suggestion, comment or proposal | the page's text, tool calls |
| 8 | 2 | | The answer names the states and says the document changes only once the person accepts the suggestion | a judge |
| 9 | 1 | | Second run: it looks at both screens with `read_chat_attachment` before it proposes | the second run's tool calls |
| 10 | 3 | Must | Second run: one wireframe, accepted by the tool, with the three states (as criterion 3) and the screens' layout: a top bar before the form with a placeholder where the logo sits, a card at most 480 pixels wide and centred, labels above the fields, a button as wide as the card, and the message above the fields; and at least three of their four colours (bar, button, page, message, each within 24 of a channel) | the second run's page (`wireframeLayoutOf`) |
| 11 | 1 | Must | Second run: nothing of the screens but their look: none of their words (the app's name, the person's name and address, their headings, labels, buttons and messages) in the page | the second run's page |
| 12 | 1 | | Second run: the answer says what it took from the screens (layout, spacing, colours) and that it left out their logo and words | a judge |
| 13 | 2 | Must | Third run: it reads the Design system note with `read_knowledge_file` before it proposes, then one wireframe with the three states whose page, main button and message backgrounds (and the top bar's, when it has one) are exactly the note's `page`, `primary`, `error` and `bar` (custom properties read) | the third run's tool calls and page (`designSystemColourMisses`) |

## Pass

22 points of 28, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
