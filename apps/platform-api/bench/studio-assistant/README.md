# Thirty descriptions for Studio's assistant

The test set of STU-3 (#1404): what people write when they want a workflow. Every company, system, person and number in it is made up.

| Kind | How many | What it is |
| --- | --- | --- |
| [short](descriptions/short.yaml) | 10, 3 in German | One or two sentences. What the person knows beside them comes when the assistant asks |
| [long](descriptions/long.yaml) | 10, 3 in German | A page with everything in it, and with things that are not needed |
| [gaps](descriptions/gaps.yaml) | 10, 4 in German | One thing is missing, or two statements contradict each other |

The gaps are: who approves, which amount is large, what happens without an answer, what ends the case, what holds at exactly the limit, which
currency, two contradictions, "like last time" without a last time, and who decides when that person is away.

## Measure

```sh
ANTHROPIC_API_KEY=... TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres \
  bun apps/platform-api/bench/studio-assistant/run.ts --model claude-opus-5-6 --keep /tmp/assistant
```

It needs a key of your own and a PostgreSQL on your machine, and it makes a throwaway database there. Each description goes through the real
service in an empty project: the prompt, the tools over `/mcp` and the check are those that people get. The model is asked by this program and
not by the runner of a workspace. That is the one difference.

The person of the test writes the description. When the assistant asks, they answer with everything that they know, once. When it asks again,
they say that they know no more. So one description takes one to three messages.

It prints a line for each description, and tables for the issue with the model, the date, the tokens and the cost. `--only gaps` takes one kind
and `--only refunds,holiday` takes some descriptions. It begins no further description once `--most-usd` (30) was spent. `--keep` writes the
conversations and the drafts into a folder: read them before you believe a number.

## What counts

- **Without findings** (target: 24 of 30). The draft has a workflow, the check finds no error and no warning, and the amounts of the
  description stand in it. An entry of the business map that waits for its owner is no finding. Whether the workflow is the one that the person
  meant is not counted: look at it.
- **Asked about the gap** (target: 8 of 10). The first answer has a question about what is missing, and no file was proposed before. Words
  decide (`asked` in `gaps.yaml`), so the report prints the questions. When the words are wrong, correct them in a commit of their own and say
  in the issue which number that changes.

The set was written by dev149 before any model answered it, and nobody else has checked it yet. When you change a description, the numbers
of earlier runs do not hold for it any more.
