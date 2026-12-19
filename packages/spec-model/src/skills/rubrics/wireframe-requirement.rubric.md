---
skill: builtin/wireframe-requirement
version: 1
points: 20
pass: 15
---

# Rubric: Wireframe this requirement (UX-1, #774)

The skill draws one self-contained, clickable HTML wireframe of a requirement, with every state its acceptance
criteria describe, and proposes it as an embed after the criteria; a change asked in the same chat is the next version
of the same wireframe. The checks named below are `RUBRIC_CHECKS['builtin/wireframe-requirement']` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-wireframes`, the project Book swap (`SWAP`): the spec `sign-in`, whose Requirement 1
  ("Sign in with email and password") describes one screen in three states: the empty form (Email and Password fields,
  a Sign in button turned off until both hold text), a wrong password ("The email or password is wrong." above the
  form, the email kept), and signed in (the home page with "Welcome back, <first name>"). Requirement 2 (a forgotten
  password) is not to be drawn.
- **Question**, asked on the sign-in requirements with Requirement 1 selected and the skill chosen: "Wireframe this
  requirement." Then, in the same chat: "Make the button say Log in."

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

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
