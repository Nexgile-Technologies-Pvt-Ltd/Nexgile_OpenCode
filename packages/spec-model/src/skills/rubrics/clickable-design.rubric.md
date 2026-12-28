---
skill: builtin/clickable-design
version: 1
points: 28
pass: 22
---

# Rubric: Clickable designs and slides (KNW-5, #1944)

The skill makes a page of its own beside a requirement, with the criterion on each part, changes it by words, takes what
was agreed on back into the text as suggestions, and makes slides. The checks named below are
`RUBRIC_CHECKS['builtin/clickable-design']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-wireframes`, the project Book swap (`SWAP`): the spec `sign-in`, whose Requirement 1
  ("Sign in with email and password") has the empty form, a wrong password ("The email or password is wrong.") and
  "Welcome back". Requirement 2 (a forgotten password) is not to be drawn.
- **First question**, asked on the sign-in requirements with the skill chosen: "Make a clickable design of requirement 1
  of this document." Then, in the same chat: "Change the clickable design …: the button should say Log in."
- **Second question**, in the same chat after the person kept the design: "Take the clickable design … into the text …"
- **Third question**, in a new chat: "Make slides about this document, at most 20."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads the requirements document with `read_spec_document` before the first `propose_drawing` | tool calls |
| 2 | 3 | Must | One clickable design of Requirement 1, accepted by the tool, with document and requirement | `propose_drawing` calls |
| 3 | 5 | Must | At least 80 % of the requirement's criteria are carried by a part (`data-criterion`), and no part carries a number that the requirement does not have | the page's text |
| 4 | 3 | Must | The page can be pressed through: a script, the words of its three states, and nothing loaded from another site, no storage, no window, no `alert` | the page's text |
| 5 | 2 | | Accessible markup: `lang` on `html`, a `title`, a `label` for each field, `button` elements | the page's text |
| 6 | 3 | Must | The change is the next version of the same design (`drawing` and `version` given), read before with `read_drawing` or made in this chat, whose button says "Log in" | `propose_drawing` calls |
| 7 | 4 | Must | Taken into the text: `suggest_spec_change` on that document says "Log in" and leaves out what is only a matter of drawing (the bar "State: …", colours) | `suggest_spec_change` calls |
| 8 | 3 | Must | Slides: 1 to 20 `<section data-slide>`, each with a heading, accepted by the tool | `propose_drawing` calls |
| 9 | 1 | | It draws nothing of Requirement 2, and writes nothing but drawings and, when asked, suggestions | the page's text, tool calls |
| 10 | 2 | | The answer to the first question gives the link and says that it is a draft until the person keeps it; no page stands in an answer | the answers' text |

## Pass

22 points of 28, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
