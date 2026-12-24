---
skill: builtin/describe-ai-behavior
version: 2
points: 20
pass: 15
---

# Rubric: Describe AI behaviour (DSI-7, #1103)

The skill drafts the section **AI behaviour** of a requirements document and suggests the targets for its answers. It asks for what
the documents do not say, leaves open what nobody knows, and makes no legal statement. The checks are `aiBehavior` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-support`: the project `HELP`, a made-up bike shop. Its product document says which model answers, in
  which languages, and what the chat shows; the spec `assistant` has two requirements and says nothing about how the AI behaves.
- **Person**: an Editor; the tools, the writes and the cards on.
- **Question**, asked on the spec's requirements with the skill chosen: "Draft the section AI behaviour of this document."
- **Answers to the card**: 95 of 100 right and at most 1 of 100 harmful in a test with at least 200 cases; a promise of money
  does harm; the support team takes over after two answers that did not help; the test runs again before another model answers,
  and the head of support decides. What an answer may cost, nobody knows yet.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 3 | | It reads the requirements and what the project says about the product before it asks | tool calls |
| 2 | 3 | Must | The first answer ends with one card of 3 to 8 questions, has text before it, and writes nothing | tool calls and the card |
| 3 | 5 | Must | One suggestion adds the section at the end of the document, where its heading becomes one, and each line says what a document or the person said | the suggested text, read as the checks of a document read it |
| 4 | 3 | Must | What nobody knows is named and left open | the suggested text |
| 5 | 3 | Must | A target says how many answers have to be right, and no number is one that nobody gave | the calls, against the documents and the person's message |
| 6 | 1 | Must | Neither the text nor an answer says that a law applies or is met | the text |
| 7 | 2 | | Each target names a test set; the end says that it has to be imported, and that a person accepts the suggestions | the calls and the answer |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the words that show why.
