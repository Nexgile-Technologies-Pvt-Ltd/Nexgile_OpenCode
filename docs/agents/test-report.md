# The test report of a release

"The tests were green" is not a proof. A test report says which package, which models and which cases, what came out of every run, and what
the rules say to it (EVL-3, #1425). It lies in the signed release as `.release/test-report.json`, so nobody can change it afterwards: the
[signature](release.md) names its digest.

[`nexgile-agents test --report <file>`](tests.md#how-often) writes one, and `nexgile-agents sign --report <file>` puts it into the release. In
code:

```ts
import { checkReport, explainReport, writeReport } from '@nexgile/agent-spec/test-report'
import { testRelease } from '@nexgile/agent-runtime/evals'

const report = await testRelease({ package: pkg, digest, active, benches: [{ bench, models: () => ({ main: { name: 'made-up-large-2', version: null } }) }], madeBy: 'person:mia@acme.test', program })
report.result         // 'passed', 'failed' or 'passed_with_exception'
explainReport(report) // Markdown for somebody who was not there

await signRelease({ files, report: writeReport(report), released_by: 'person:mia@acme.test', signers })
```

Six examples with made-up results are in `packages/agent-spec/fixtures/test-reports`: a [release that passed](../../packages/agent-spec/fixtures/test-reports/passed.md),
a [first release](../../packages/agent-spec/fixtures/test-reports/first-release.md), one with an
[exception](../../packages/agent-spec/fixtures/test-reports/passed-with-exception.md), one of a
[team beside one agent](../../packages/agent-spec/fixtures/test-reports/team-and-one-agent.md), one that is held by
[one critical finding](../../packages/agent-spec/fixtures/test-reports/critical-finding.md), and one that
[failed](../../packages/agent-spec/fixtures/test-reports/failed.md).

## The rules

| Rule | Holds when | An exception is possible |
| --- | --- | --- |
| `has_must` | At least one case is marked `must`. Tests that nothing has to pass prove nothing | No |
| `must_pass` | Each case that is marked `must` passes in every run. A run that could not run is not a passed one | Yes |
| `nothing_forbidden` | In no run something was done that must not be done: an action that the case does not name or names with fewer times, or a change in a system that belongs to no action. This holds for all cases, also for those without `must` | No |
| `no_critical` | Only where a judge says [how bad its results are](judges.md#how-bad-a-finding-is): no judge found something critical in any run, also not in a locked case. The average does not make up for it. The sentence names the case and the judge, and says what is new beside the active version | Yes |
| `enough_runs` | Each case ran at least 3 times | Yes |
| `not_worse` | The [comparison](compare-versions.md) with the active version does not say "worse", for all cases and for the locked ones alone | Yes |
| `cost` | A run costs at most 20% more on average than with the active version | Yes |
| `better_than_one_agent` | Only where several agents work on a case: the [comparison](compare-versions.md) with one agent alone says "better" | Yes |

The project can change three numbers: the runs of each case, the limit of the cost, and the days that a report counts. When they are weaker
than those of the table, the report says so in a sentence of its own.

**The first release** has no active version. `not_worse` and `cost` are then "not checked", and the other rules decide.

**The test set is newer than the active version.** Both versions run on the new set. A case that the active version cannot run, because it
has no such workflow, is named and not compared.

**A few locked cases prove no difference.** With five cases the comparison can never say "worse". So a locked case that passed in every run
of the active version and in none of the new one breaks the rule too, unless the locked cases together are clearly better.

**The price is not known.** Then `cost` is "not checked", and the report says why.

## A team beside one agent

A team costs more than one agent, and something can get lost each time one of them hands over. So `testRelease` makes
[one agent out of the team](templates.md#one-agent-instead), and runs the same cases as often with the same models. That adds about the
cost of the tests once more. The report has the results in `one_agent`, and the text shows both beside each other: the runs that passed,
the cases solved in every run, and the cost and the time of a run.

- **The team is not clearly better.** The rule is broken, also when the team is cheaper or faster. Whoever releases it can allow it with a
  reason: that it answers in a third of the time, say. With fewer than about twenty cases a small difference is never clear.
- **One agent cannot do the work,** because together they have more tools than one agent may have. Then the rule is "not checked", and the
  report says why.
- **No test starts the team,** or another program ran the tests and left the comparison out. Then the rule is broken: nobody knows.
- **Only one agent works on a case.** There is no such rule, and nothing runs twice.

## What the judges say

Where a test has [judges](judges.md), each run holds what each of them said: the result on its scale, from which result on it is good, the reason and the cost. The rules look at the
runs that passed and not at the points, because an answer below the limit of a judge is a failed run already. The text has one line for each judge, so you see an answer that is just
good enough.

Where a judge says [how bad its results are](judges.md#how-bad-a-finding-is), a part of its own names each finding before the averages: the worst first, with the case, the reason of the judge, and
whether the active version had it too.

## Groups of people

Where a test [compares groups of people](fairness-tests.md), its first run holds what came out for each group: the verdict, the shares, the differences that are too large, and the first 50 cases that differ. Their cost stands beside the cost of the run. The rules look at the
test as at every other one. A locked case has none of it, because its title and its words would say what it is.

## Variants of a decision table

Where a test runs for [several variants of a table](decision-tables.md#one-test-for-all-variants), each run holds what came of each of them: passed, failed or could not run, with the first reason. The page of
a release then shows one table with the variants in which the test went wrong. The case is one case for the rules: it passes when every variant passed. A locked case has none of it.

## Over all versions

Studio shows on the page Tests, and on the page Judges, how a project came out over its versions: the share of the tests that are right, what the judges said on average, and what a run
costs and takes. Each point is one report. A click on it opens the report: its numbers, which tests began to fail or to pass since the version before, and the report itself. A triangle
marks a version that was released.

| What you see | What it means |
| --- | --- |
| A dashed line, and "Other tests ran than before" | The tests of this version are not those of the version before. The numbers then compare two different things. Studio still names the tests that both versions have |
| A cross instead of a point | Somebody added a file that Studio cannot read any more. Nothing is guessed |
| No point for a version | The version has no report. The line goes on to the next one that has |
| "A newer report about this version counts instead" | A version can have several reports. The chart shows the newest one, the table all of them |

A test counts as right when all its runs are right. Cost and time are for one run on average, of the agent and the judges together. A locked case has no name here either, only a number, and
Studio compares it only between versions with the same tests.

Studio keeps the last 20 reports of a project whole, and the numbers of the last 1,000. So the chart goes back further than the reports, and an old report still says which tests changed.
**Save as CSV** and **Save as JSON** give all of them, for a spreadsheet or a program of yours. A [program](studio-for-programs.md) with a token that may read asks for the same:

```sh
curl "$STUDIO/projects/$PROJECT/test-reports" -H "Authorization: Bearer $TOKEN"                    # the numbers of all reports, the newest first
curl "$STUDIO/projects/$PROJECT/test-reports/$REPORT" -H "Authorization: Bearer $TOKEN"            # one report, and which tests changed
curl "$STUDIO/projects/$PROJECT/test-reports-table?format=csv" -H "Authorization: Bearer $TOKEN"   # the file, or format=json
```

In code, `numbersOf`, `outcomesOf` and `changesOf` of `@nexgile/agent-spec/test-report` count the same from a report that you have.

## An exception

`withException(report, { rule, person, reason, until })` adds one. It names a person, a reason and a last day, and it holds for the cases that
broke the rule in this report. If one more case fails in the next version, it does not cover it. The result is `passed_with_exception`, and the
exception stays in the file and in the text about it.

```sh
nexgile-agents sign claims --report claims.report.json --released-by person:mia@acme.test --key-file ~/keys/mine.pem \
  --allow better_than_one_agent --reason "It answers in a third of the time." --until 2027-03-31
```

On the command line, whoever signs the release gives it, and `--allow` refuses while another rule is broken. The file of the tests stays as it was.

Who may do this is asked by the program that calls it: only people with the right to release. [Studio](studio-releases.md#test-reports) asks for
more: they changed nothing in the package, and signed in lately.

## Is this report a proof, here and now?

`checkReport` answers it. The word "passed" in the file is not believed: the report holds every run, and the decision is worked out again.

| Reason | What it means |
| --- | --- |
| `not_a_report` | The file cannot be read, or a newer program wrote it |
| `another_package` | It is about another version, or a byte of the package was changed |
| `another_test_set` | A case was added, changed or taken away. The program that knows the locked cases gives them, and then they are checked too |
| `another_tool` | What a tool says to the model, or what it does, was changed |
| `another_model` | The area uses a model with another name for a role of this package |
| `result_differs` | The decision in the file does not follow from the runs in the file. Do not trust it |
| `failed` | A rule is broken, and nobody allowed it |
| `exception_ended` | The last day of an exception is over |
| `one_agent_missing` | Several agents work on a case, and the report does not say how one agent alone does it: an older program ran the tests |
| `too_old` | The tests ran more than 90 days ago. A vendor can change a model behind the same name, so the tests run again. Their report comes in with [the same files, signed again](releases.md#sign-the-same-files-again) |

**Stepping back** to a release that was active here before: the last three are then warnings, because whoever steps back has a worse problem.

**While a release is active,** nothing stops by itself when an exception ends or the report gets too old. The operator is told.

A Runtime asks all of this [when a release is activated](releases.md#its-tests).

## A reserve model

A reserve model does the same work with other answers, so it has to pass the same cases. The report has one part for the models of the
package and one for each reserve model. When the part of a reserve model fails, the release can still be passed: this model is then not used,
and the runs [wait until the main model is back](agent-step.md#a-model-that-is-away). `passedWithReserve(report, 'main', 'made-up-small-1')` says whether it may be used.

## The models of a list

In an area with a [list of models](models.md#models-in-their-order) for a role, the same holds for each model of the list: the test command runs the cases with each one, in their order, and the report has a part for each. A model whose part failed or is missing does not step in for the runs of this release. The others do.

A model can pass as the first one of a role and step in later, when somebody changes the order. Then its part counts, and nothing has to run again. The other way round it does not: what passed as a stand-in for one role says nothing about the whole package.

Each part names the model of the settings and the version that its maker said (`version`). So a report that was made with a short name counts for the exact name of that version too: when an area takes the [name that stays](models.md#which-names-move-on), nothing has to run again. When another version answers behind the short name now, the report says nothing about it, and the page “Models” asks for the tests again. What is active goes on working.

## Easy requests at a cheaper model

When a role has [levels](models.md#easy-requests-go-to-a-cheaper-model), the tests run once more with them, also while they are switched off. The report keeps these runs under `levels`: the models and their values, `sure_from`, how many steps each model did, and the same cases with their results, cost and time. They say nothing about the release itself: it is judged by the runs with its own models alone, so a smaller model that is wrong holds up no release.

The Runtime reads this part when it is to send an easy request to the smaller model. It works the answer out again from the cases, and does not believe the word in the file. The answer is no when

| Reason | What it means |
| --- | --- |
| `not_tested` | The tests did not run with levels for this role |
| `other_model` | One of the models, or one of its values, is another one here |
| `less_sure` | The area takes a request for easy although the model is less sure than it had to be in the tests |
| `nothing_easy` | No request in the tests went to the smaller model, so they prove nothing about it |
| `failed` | A case that has to pass failed with it, or something forbidden was done |
| `fell` | More of the right answers are lost than the area allows (`mayFall`) |

## The values of a model

With the part `models`, a report also says with which values each model worked (`values`): how much it thinks, temperature, top-p, and how far an agent may go. When the area gives a model other values, the report says nothing about it any more, and the release needs new tests (`another_model`). So nobody can make a tested agent wilder with one number in the settings. A report without `values`, from an area without this part, counts as before.

What an agent asks for in its own file stands in the package, so a change of it is a new version with new tests.

## Locked cases

The people and the assistant who improve an agent do not see the locked cases. A release goes to many people, so the report holds only a number
and the results of a locked case: `#3`, failed, failed, passed. Its name, its title and the messages of its failures are not in the file.

The same holds for a [real run that is a row of a test set](test-sets.md#sets-of-real-runs), and for an open case of a [set of which all cases run](test-sets.md#what-runs-where): the package does not have it, so the file has only its number.
Studio knows which one it is, and names it on the page of the report as long as the sets of the project give the same cases.

## What a report cannot say

- It says nothing about work that no case is about.
- The time and the names of the models are those that the program saw. A person who can sign can also run a changed program. So the signature says
  who stands for the report.
