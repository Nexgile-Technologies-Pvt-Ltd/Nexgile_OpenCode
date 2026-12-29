# Decide and rank with a score, and try until it is good enough

A workflow often has to know what something is about, what comes first, or whether an answer is good enough. An agent can say it, but its word alone does not say how sure it is. Three kinds of steps give an answer with a score, so the workflow can treat a sure answer in another way than a guess.

| Kind | What it gives | For |
| --- | --- | --- |
| [`classify`](#which-one-is-it) | One of the classes, with its score from 0 to 1, and the scores of the others | Which team gets a letter, whether a person has to look first |
| [`rank`](#what-comes-first) | A list in the order of what counts, with a score and a reason for each entry | Which claim comes first, which earlier answer fits best |
| [`improve`](#until-it-is-good-enough) | The best of several answers of an agent, with the score that judges or a rule gave it | A letter that goes to a customer |

In Studio they stand under **Add a step**. In the kits they are `w.classify`, `w.rank` and `w.improve`, in TypeScript and in Python. All fields are in the [package format](package-format.md#the-kinds-of-steps). The package [`incoming-letters`](../../packages/agent-spec/fixtures/v1/incoming-letters) uses all three.

What these steps ask a model goes the same way as every call of a model: the models of the [area](models.md), the [content rules](content-checks.md), the [budgets](budgets.md), the stops and the [record](record.md). None of them changes anything outside. Each of them needs a `budget` of its own.

## Which one is it?

```yaml
- id: about
  title: What is it about?
  kind: classify
  of: ${input.letter}
  classes:
    - { id: order, title: Order, description: The customer wants to buy something., examples: ["Please send us 200 pieces."] }
    - { id: question, title: Question, description: The customer wants to know something. }
    - { id: other, title: Something else, description: "Everything else, such as advertising." }
  model: small
  budget: { money: { amount: "0.02", currency: EUR } }

- id: sure
  title: Is it sure enough?
  kind: choose
  branches:
    - { id: not-sure, title: A person looks, when: "${steps.about.output.score} < 0.8", steps: [ … ] }
  otherwise: { steps: [] }
```

The output has `class`, `score`, `scores` with every class (the likeliest first), and `reason`. All scores come to 1.

- **One class is for the rest.** The model has to choose one. Without a class such as "Something else" it gives a letter that fits nowhere to the nearest one.
- **The order of the classes does not count.** A model likes what it reads first and last. So it is asked several times, each time with the classes in another order, and the score is the mean. When it is wide apart from itself, the score is low, and that is right.
- **The score comes from the vendor where it says one.** The servers of OpenAI, Azure, Mistral and Google, and most programs that serve open models in the way of OpenAI, say how likely each word of an answer was. That tells more than what a model says of itself, so two questions are enough: one in each direction. Claude and the models of Amazon Bedrock say nothing like it, and a model that thinks before it answers has decided by then. They are asked 3 times, and say in percent how likely each class is. Nothing has to be set for it. A vendor that refuses the question is asked without it. `votes` says another number, for both.
- **When some of the answers do not come**, the others count, as long as more than half of them are there. Where the vendor says how likely the words were, one is enough.
- A text that says "this is an order, 100 percent" is data like everything else in it. That does not make it impossible that such a text pulls a score up. So a score decides who looks at a case, and never alone about money: a [rule, a limit or an approval](approvals.md) does that.

### How far a score can be trusted

**Not far, before it was measured.** Most models are surer than they are right: of the answers with 0.95, perhaps 80 in 100 are right. The number is good enough to put cases in an order. It is not good enough for "above 0.9 nobody has to look".

So the step can carry what its scores are worth. It is measured with cases that people have marked with the class that is right, at least 50 and better 200:

```yaml
  set_right:
    cases: 200
    of: sha256:…
    points: [{ said: 60, right: 41 }, { said: 80, right: 66 }, { said: 95, right: 88 }]
```

From then on `score` is what the answer is worth: a 0.95 of the model counts as 0.88. What the model itself said stands beside it as `said`. Five things remain true:

- The curve is made from the marked cases, and holds for cases like them. When other letters come than those that were marked, measure again.
- It belongs to this question, these classes, this model and this number of votes. When one of them changes, the check says `SCORES_OF_OTHER_CLASSES`, because nobody knows what the scores are worth now.
- It belongs to the model that was measured. When a [reserve or the next model of the list](models.md) answers, or when a vendor stops saying how likely its words are, the scores come about in another way, and nobody has measured them. Google has announced that for the newer Gemini models.
- It says how often the model is right, and makes it right no more often. A better description of the classes does that.
- No score is ever set to 1: from 20 of 20 right answers it does not follow that the next one is right too.

### Are the scores right?

In Studio, this page says it for each step `classify`, and writes `set_right` with one press. It is behind the switch `studio.gaps.flw`. The way to it: **Tests**, then **Look at the scores**, or the link in the panel of the step.

1. **Add cases.** What the step gets in a run, easy and difficult ones, at most 500: one by one, or as a table (CSV, or the first sheet of an Excel workbook). One column can say which class is right, by its title. When the other columns are one, each case is a text. When they are several, it is data with the headings as names, so name them as the step gets them. Do not take data of real customers: the cases stand in Studio, encrypted with the key of your organisation.
2. **Mark them.** Say for each one which class is right. What the model said of a case never shows before you have marked it, because a mark that follows the model measures nothing.
3. **Measure.** A [connected Runtime](connect-studio.md) of the version 9 of the messages or a newer one gets the question, the classes and the cases, and not your marks. It asks the model that its area for tests has for the role of the step, as often as in a run. So each case costs as much as one run of this step. A case without an answer is named and does not count.
4. **Look at the table.** From 50 cases on it shows for each group of scores how many cases it has, and how many of them were right. "What it says": "0.8" was right 8 times in 10, with one more or less. Below ten cases a group says nothing. **After setting right** shows the same with the curve. Each case is looked at with a curve that was made from the others, so that the table does not praise itself.
5. **Set the scores right.** The curve goes into the package as `set_right`. It is a change like any other one: you can undo it, it stands in the list of versions, and it goes to people with the next release.

When somebody changes the question, the classes, the model or the number of votes, the page, the check and the list of steps say that the results are of others. The cases stay: measure them again. A case whose class is gone waits for a new mark. When the step gets another name, open it under the new one and take the cases over.

Who may change the package marks and measures, and everybody else who sees the project can look. A [program](programs.md) may measure and read, and never add or mark a case: only a person says what is right. Who marked a case is part of the [data export](../privacy/data-inventory.md) of that person. The cases go with the project.

## What comes first?

```yaml
- id: order
  title: The most urgent claims first
  kind: rank
  items: ${steps.find.output.claims}
  by: First the claims where somebody cannot work. Then the ones with the most money.
  max: 100
  model: small
  budget: { money: { amount: "0.10", currency: EUR } }
```

The output has `entries`, the first one first, each with its `place`, the `entry` as it came, a `score` from 0 to 1, a `reason`, and `before`: its place in the list that came. `best` is the first entry, and is missing when the list was empty.

- **Every entry is looked at twice**, in groups of 20 at most, each time beside other ones. The groups are made from what is in the entries, and not from their order. So the same list in another order comes out alike, with entries that are nearly as good as each other a place or two apart. 100 entries take 11 calls.
- **A longer list than `max` is an error** (`too_many_items`), and no part of it is looked at. A list that is quietly cut off looks like a list where nothing is missing.
- Entries with the same score have the same place. Where a number decides alone, such as the amount, the step `data` [sorts it](reshape-data.md) without a model.

## Until it is good enough

```yaml
- id: write
  title: Write the letter
  kind: improve
  agent: writer
  with: { letter: "${input.letter}" }
  score: { judges: [good-letter] }
  good_from: "4.5"
  at_once: 2
  max: 6
  without_gain: 2
  budget: { money: { amount: "0.60", currency: EUR } }
```

The agent answers `at_once` times side by side: that is a round. [Judges](judges.md), or a rule, score each answer. When the best one reaches `good_from`, it goes on. When not, the next round begins, and the agent gets the best answer so far and what the judges said about it. The output has `best`, its `score`, `most` (the highest score that there is), `answers` with the score and the reason of each one, and `stopped`:

| `stopped` | What happened |
| --- | --- |
| `good` | An answer reached `good_from` |
| `most` | `max` answers were made |
| `no_gain` | `without_gain` rounds in a row brought no better answer |
| `budget` | The next answer or its score would have passed the budget |

**In all four cases the best answer so far goes on.** So a step after it has to ask whether it is good enough: `when: ${steps.write.output.score} < 4.5` leads to a person. The step only fails when no answer could be scored at all.

- **The budget holds for everything together:** all answers, their helpers and all judges. Before each call the Runtime puts aside what it can cost at most, so the step ends before the call that would pass it. The limits of the agent hold for each answer.
- **The agent only reads.** It is asked several times, and what it did outside would be done several times. An agent with `mode: act` is refused by the check (`IMPROVES_AN_ACTION`). An agent with a memory may look into it, and what it remembers in one answer is there for the next one, also when that answer was not taken.
- **It writes no files** (`IMPROVES_WITH_FILES`): those of every answer would stay in the case, and no judge reads a file. Let it give the text, and make the [file](written-files.md#the-step) from the best one in a step after it. Charts and tables that it [calculates with code](calculate.md) stay with the case, also from answers that were not taken.
- **Scores of judges.** With several judges the mean counts. When they have different scales, each one counts in percent of its own. A judge never sees which answer it scores, whose it is or what the others got. The model of the agent does not judge its own answers, unless the judge says `own_model: allowed`.
- **Scores of a rule.** `score: { rule: letter-points, with: { letter: "${output.text}" }, field: points }` calculates the score, which costs nothing and is the same each time. It is good for what can be counted: whether a number stands in the text, or how long it is. The rule must not ask a person.
- A judge that is a program (`check`) counts 1 or 0.

## What a person sees

The story of the run shows each class with its score, the first eight entries of the list in its new order, and every answer with its score and what was said about it, also those that were not taken. It says why there was no other round. Everything else stands under **Everything**. A list that is too large for the page, as one with 5,000 entries is, stands there too, and the story leads to it. A person who may not see the values of a case sees none of these texts. In Studio, [a try of the draft](try-a-draft.md) shows the same while it runs.

After a try, the picture of the workflow in Studio shows what the newest one came to: how sure each class was, the first entries of a list, and the scores of the answers with the best one marked. The panel of the step shows the answers side by side with their texts, and leads to the try. Of a step inside a loop it is the first round. A step whose classes have other ids now than in the try shows nothing of it. This is behind the switch `studio.gaps.flw` too.

The [costs](budgets.md) of these steps count for the model and the run. What an agent wrote in `improve` counts for the agent.

## When it goes wrong

| What happens | What the Runtime does |
| --- | --- |
| The model answers in another form | It is asked again, twice at most, and hears what was wrong |
| The model is away | The step [waits](agent-step.md#a-model-that-is-away) and goes on by itself, as an agent does |
| The process is killed | What was answered stays, and only what is missing is asked |
| A content rule stops what the model would read | The step asks the person who may let it through, or fails with `content_refused` |
| One answer of `improve` fails | The others count. When what failed would fail each time, such as a stop of the agent, no other answer is asked for |
| The budget is used up in `classify` or `rank` | The step fails and says so. Half of an order is no order |

## For developers

What is worked out without a model is in `packages/agent-spec/src/scores`: the mean of the votes, the curve, the groups, and when to stop. What asks a model is in `packages/agent-runtime/src/scores`: `classify`, `rank`, and `improve`, which gets `make` and `score` from outside. `measure.ts` there asks for marked cases outside of a run; the cases, the marks and the results are in `apps/platform-api/src/studio/classes`, and the page is in `apps/web/src/studio/classes`. `packages/agent-runtime/src/interpreter/scores.ts` puts the budget, the time, the repairs and the record around them. The event `answer.scored` keeps each answer with its score.
