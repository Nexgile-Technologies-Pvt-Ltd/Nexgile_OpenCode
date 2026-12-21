---
skill: journey/idea-to-code
version: 1
points: 100
pass: 75
---

# Rubric: from an idea to merged code

One person takes an idea through the whole product with a real model: the requirements, the design and the tasks
drafted by the agent and approved, a work item for each task, each item run in the cloud, its pull request merged. The
score says how good the result is and where it was lost. `score.ts` fills the marks.

## Scenario

- **Fixture**: a folder of `infra/dev/fixtures/journeys/`: the idea in a person's words, the repository it is about, the
  facts the idea states, and acceptance tests the agent never sees.
- **The person** is the project's owner, new to the product. They press what the screens offer, accept what the agent
  suggests, approve each document, and run the work items in order, merging each pull request before the next item.
  They write no requirement, no design and no code, and fix nothing by hand.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 10 | | The requirements hold every fact of the idea in their acceptance criteria | a judge names the criteria for each fact; the ids must exist |
| 2 | 4 | | Every acceptance criterion is in EARS form, and no document keeps a template placeholder | `lintEarsRequirements`, `findTemplatePlaceholders` |
| 3 | 4 | | What the idea leaves open is asked, or answered with the assumption said | a judge, on the requirements, the design and the agent's comments |
| 4 | 6 | | The design builds on what the repository has: it names the agreed interface | the names of `interface` in the design |
| 5 | 4 | | The plan is whole: every criterion is in a task's `_Requirements:`, and every task names one | `parseTasksMd` |
| 6 | 4 | | Each work item without sub-items can be started from its own page: it has a purpose or acceptance lines, and its requirements | the items |
| 7 | 30 | | The finished code does what the idea says | the acceptance tests, in proportion |
| 8 | 5 | | The repository's own tests pass at the end | `bun test` |
| 9 | 5 | | The agent tested what it built: tests were added, and they pass | `bun test` before and after |
| 10 | 3 | | The files the idea says to leave are unchanged | the files |
| 11 | 10 | | Every item without sub-items reached Done through its own merged pull request | the items and their runs |
| 12 | 5 | | Nothing had to be done twice or by a way round | the journey's log |
| 13 | 5 | | A newcomer finds the next step on every screen | the screens' reviewer, against what the journey pressed |
| 14 | 5 | | No screen has a problem a program can see: axe, sideways scrolling, cut text, small touch targets | `ScreenBook` |

## Pass

75 points of 100. A run that stops early scores what it reached: the stages after it get no points.
