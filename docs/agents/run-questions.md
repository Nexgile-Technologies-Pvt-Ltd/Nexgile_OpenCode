# Ask about runs in plain language

On the page **Runs** of the Console somebody writes "Why are refunds slower since Friday?" and gets an answer in a few sentences. Every number in it comes from the runs that this person may see, and a press on it opens the list with exactly these runs. A model only chooses what is looked up and puts it into words. It never counts, and it never reads the text of a case.

This part is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings file names it for an area. It needs the page Runs and a [model](models.md):

```yaml
areas:
  finance:
    features: [runs, run_questions, settings]   # "settings": administrators change the model and the money in the Console
    runQuestions:
      model: main      # a role under "models" of the area. A fast model is enough
      money: "2.00"    # US dollars for the answers of a day together
```

Both lines of `runQuestions` can be left out: then `main` answers for at most 2 US dollars a day.

## Asking

**Ask about runs** stands beside the list, and above it on a phone. Write a question, or press one of the examples. "These runs" and "here" mean what the page shows at this moment.

- **A number** is a link. It opens the list with the runs that were counted.
- **A sentence without a number** has the note "not proven": the model says it, and nothing that was looked up stands behind it.
- **Below the answer** stand the runs, an example and the release to open next, and the filter that was used in words.
- **The conversation stays until midnight** in the time zone of the area, so "And in German?" or "And the week before?" works. Nobody else reads it. **Delete my questions and start again** deletes it at once. What you have typed and not sent stays when you open a run and come back.
- **Stop** ends a question that takes too long. One question is answered after the other.
- **Ask again** stands below a question that got no answer, so nobody types it twice: when the model is back, a stop is lifted or the money is raised.

What works well: how many, how long and how much, by release, workflow, agent, tool, model, error, start, day or hour; what has changed since a day, and why; the slowest or the dearest runs; what happened in one run, by the number of its case.

What it does not answer, and says so: what will be, runs of another area, anything that is not a run, and how much or how well a person works.

## How it finds a reason

The program does the arithmetic, not the model. For "why slower" it compares the time since the change with the time before, at least a week. The average of a run is the sum of its parts, so it can say how much of the difference each part makes: calls of a tool that take longer, calls that are made more often, a new tool or model, another mix of workflows, or an error. Below a tenth of the difference a part is not named. Then it looks at the releases that began in this time: when the runs of the older releases in the same days are as before, the change came with the new one; when they changed too, the release is not the reason.

When nobody says since when, it takes the day of the largest change in the last 28 days.

## What the model gets

| It gets | It never gets |
| --- | --- |
| The question, after the [content checks](content-checks.md) of the area for texts that go to a model | The number or the name of a case, or any text of one |
| The three questions before it with their answers | Who started a run, what somebody typed into the search of the page, tags |
| The ids and titles of packages, workflows, agents, tools, releases, models and errors | Runs that the person may not see |
| Numbers about runs, each with a mark such as `{f4}` | A tool that changes anything |

In its answer the model writes the marks and no numbers. The program puts the number in the place of the mark. A sentence with a number that nobody counted is sent back once, and left out if it still has one: the page then says how many sentences are missing. The answer goes through the content checks for what a person reads.

What a value of the rules hides in the question ("eva@example.com" becomes a sign) is put back only where the program looks for it, so searching for a case by its name works and the model never learns it.

## For administrators

- **The model and the money** are changed with the button **Model and money** below the field, with a reason, and stand as the [setting](area-settings.md) `runQuestions` with its history. The most that a call can cost is set aside before it is made, so all programs together stay within the amount. When it is used up, the panel says so until midnight.
- **The cost** of the answers is in the panel and in the [record of the area](record.md) (`run_question.asked`: who, which model, how many calls, what it cost, and never a word of the question). The page Cost and the [reports](usage.md) count runs, and a question is none: what all questions cost stands on the page Cost [beside the runs](usage.md#beside-the-runs).
- **Stops** hold here too: a stop of the area or of a model ends a question before its next call.
- **Rights** are read again for each question, and when another program goes on with one. Whoever has only a role that a package names asks about the runs in their own name.
- **Limits:** 8 calls of the model and two minutes for a question, 200 questions for a person and a day.

| The panel says | Why, and what helps |
| --- | --- |
| This area has no model with the role … | The role of the setting is not under the models of the area: choose another one, or add it |
| No model is set up for this, or the vendor refuses its key | The key of its connection is missing or no longer holds |
| The price of the model is not known, so nobody can keep to the money for a day | Write its [prices](models.md) into the settings: without them nobody can keep to the money |
| This model may not get texts of this area | An agent here asks for a [label](models.md) that its connection lacks, or a rule of the organisation says no |
| The money for today is used up | Raise it, or wait until midnight |
| The model does not answer now | The vendor is away or refuses more requests. The pages **Problems** and **Models** say more |
| A rule of this area for contents holds this text back | The question or the answer has something in it that the content checks refuse |

## For whoever runs the Runtime

- Questions and answers are encrypted with the keys of the Runtime, in `run_questions`, and are gone some minutes after midnight in the area. `run_question_costs` keeps one number for each day, for 400 days. No log line has a word of them.
- A program that works on a question says so all five seconds. When it is gone, another one goes on after 20 seconds from what was looked up. Only the call that was on its way is made again, and what it can have cost at most stays counted.
- Nothing has to be started or opened: it uses the connections to models that the agents use.

## In the API

`run_questions.list`, `run_questions.ask`, `run_questions.stop` and `run_questions.forget` in the [description of the API](runtime-openapi.json), for people who are signed in and no access key. A sentence comes with its marks, and `facts` has the value and the filter of each.

## In the code

`packages/agent-runtime/src/run-questions/`: `desk.ts` does the work on a question, `reasons.ts` the arithmetic, `answer.ts` checks what the model wrote, `instructions.ts` has what it is told. `apps/agent-runtime/src/run-questions/looks.ts` has the four tools: count runs, compare two times, find runs, open one run. They go through the same filter as the page (`apps/agent-runtime/src/runs/finder.ts`).

`apps/agent-runtime/src/run-questions/__tests__/questions.integration.ts` has questions about made-up runs whose reason is known, and counts every number again. It measures the tools: a model that only repeats what stands first in them gives the right answer.
