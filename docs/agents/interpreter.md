# How a workflow runs

A workflow of an [agent package](package-format.md#workflows) is a file with steps. The interpreter is the one program that does them, with the same meaning on a laptop, in a test and in production. This page says what happens to a step in each case, for those who write workflows, those who run them and those who change the code.

The code is in `packages/agent-runtime/src/interpreter`. It runs on the [durable engine](engine.md) under the name `workflow@2`. What it writes into PostgreSQL is in `packages/agent-runtime/src/runs`.

## The order of the steps

- Without `after`, a step waits for the step above it in the same list. With `after`, it waits for exactly the steps that it names; `after: []` waits for none. So steps that do not wait for each other run side by side.
- A step begins when all steps that it waits for are over: done, skipped, or failed with an `on_failure` that goes on.
- `when` is asked at that moment, about the true value also where the area [hides it](content-checks.md#what-a-workflow-does-with-it). When it is false, the step is skipped, which counts as over. The steps after it begin, and can ask with `is_missing(steps.<id>.output)`.
- **What runs side by side never cuts off its neighbour.** When a step fails or an `end` is reached, the steps beside it come to their own end, and what comes after them does not begin. So the result does not depend on which of two was faster.
- When several of them stop the list, the one that counts is: the time of the run is over, before a failure, before going back to read again, before an `end`; among the same kind, the one that stands first in the file.

## What each kind does

| Kind | Done when | Failed when |
| --- | --- | --- |
| `read` | The gateway gave the data, in the shape that the package says | The gateway or the system refused, or was not there after all attempts |
| `action` | The business system has done it. While a person decides, the step waits | It was refused, by a rule, a limit, a person or the system (`approval_refused` when nobody answered in time), or nobody knows whether it happened |
| `agent` | The answer has the shape of the agent's `output` | A limit was reached, or the answer was wrong again after the repairs. `retry` starts the agent anew. While its model is away, it [waits](agent-step.md#a-model-that-is-away), and fails only where an `on_failure` has an answer |
| `rule` | The rule was decided. A rule with `decided_by` that has no answer of its own asks this role, for 2 days | No row fits, nobody answered, or the rule must not decide now (`rule_not_in_use`) |
| `ask` | A person answered. After `deadline` the stand-in is asked once more | Nobody answered: `no_answer` |
| `data` | The [results](reshape-data.md) are calculated. It reads and changes nothing outside, so it is simply done again when the process was killed in it | One of them cannot be calculated: `expression`, with the name of the result, the item and why. A hash key of the area that cannot be used: `hash_key` |
| `script` | The [script](scripts.md) gave a result in the shape of `output`, in a [sealed box](sealed-box.md). It changes nothing outside. A result that was not written down is worked out once more | It has a mistake (`script_failed`, `script_result`), it reached a limit (`code_time`, `code_memory`), or no box could be had. Only that last one is tried again |
| `classify` | [One of the classes has its score](scores.md#which-one-is-it), as the mean of several answers of a model. While the model is away, the step [waits](agent-step.md#a-model-that-is-away) | A limit of its `budget` was reached, half of the answers or more were wrong again after the repairs, or a content rule holds back what it looks at (`content_refused`) |
| `rank` | Every entry was looked at twice, and [the list is in its new order](scores.md#what-comes-first). For an empty list no model is asked | As for `classify`: a part of an order is no order. More entries than `max`: `too_many_items`, before the first one is looked at |
| `improve` | [The best answer so far](scores.md#until-it-is-good-enough) is good enough, or `max`, `without_gain` or the `budget` ends the tries. `stopped` says which | No answer could be scored at all. One answer that fails does not count |
| `plan` | [The agent has put together](plans.md) what its workers brought. `complete` says whether something is missing, and `missing` what. The step waits while a person looks at the first plan | A person did not want the work (`plan_refused`) or nobody looked at the plan (`no_answer`), no worker brought a result (`nothing_done`), or the first plan or the end failed as in an `agent`. One worker that fails ends nothing: the planner hears it |
| `computer` | [The agent has worked on a computer of its own](computer.md), and its answer has the shape of the agent's `output`; `files` names what it wrote and what the sites gave. While a person decides, signs in or works on the computer, the step waits, and that time counts for none of its limits | There is no computer here or it stayed away (`no_computer`), or a limit of the step was reached or the answer stayed wrong, as in an `agent`. Nobody knows whether something that was approved was sent, because the browser ended in that moment (`action_unknown`): then the step is never done again by itself |
| `workbench` | [The agent has worked at a shell of its own](workbench.md), and its answer has the shape of the agent's `output`; `files` names what it handed out. While a person decides about a package or works there, and while no workbench is free, the step waits, and that time counts for none of its limits | There is no workbench here, none was free for a long time or the service stayed away (`no_workbench`), its folder is not there any more (`data_deleted`), or a limit of the step was reached or the answer stayed wrong, as in an `agent` |
| `remember` | What the workflow [keeps from one run for the next one](kept-values.md) was read or changed. A step that is done again changes it once | Another run was faster than `only_if` (`value_changed`), or the value may not be kept: [all codes](kept-values.md#what-is-not-kept) |
| `keep-in-knowledge` | The documents [stand in the knowledge base](knowledge-bases.md#a-step-that-keeps-a-document) and can be found, with `then: go_on` as soon as they are on their way. The step waits while they are read and while the owner of the base has not said yes. A step that is done again changes the base once | The base does not take documents of this package (`base_not_open`), its owner has said no (`refused_by_owner`), nobody can read a document (`unreadable`), or it was not there by the `deadline` (`not_in_time`) |
| `protect` | The value or the file is [encrypted, opened, signed or checked](protect.md) with a key of the area. What was opened stands nowhere in the record: a sign stands for it. A step that is done again after a stop encrypts anew, and what it gave before is nowhere. While the place where the key lies gives no answer, the step waits | The area has no such key, or it is not there for this (`no_key`); the text was locked with another one (`other_key`) or changed (`changed`), or it is not locked at all (`not_locked`). A signature that is wrong is no failure of a step that checks: `valid` says it |
| `write-file` | The [file](written-files.md) is written and kept for the case. A step that is done again has the same file and no second version | A value is missing at a place, or the file is too large (`file_not_written`); the case has too many (`too_many_files`); the area does not work with files (`files_not_here`) |
| `code` | The [function of the customer](workers.md#use-it-in-a-package) gave a result in the shape of `output`. While no worker has it, the step waits | It failed, or its result has another shape |
| `wait` | The time has come, or the event with this `key` | No event until `deadline`: `no_event`. An empty key: `empty_key`. Keys are compared [in one spelling](starts.md#one-key-however-it-is-written) |
| `choose` | The steps of the first branch whose `when` is true, or of `otherwise`, are over | A step inside failed, or nothing fits and there is no `otherwise`: `no_branch` |
| `parallel` | The steps of all branches are over, at most `at_once` branches at a time | A step inside failed: `inside_failed` |
| `each` | The steps are over for each item, at most `at_once` at a time. The results have the order of the list | At least one item failed: `items_failed`. The others are done all the same, and the output says for each one what happened. More items than `max`: `too_many_items`, before the first one |
| `repeat` | `until` was true after a round | It was still false after `max` rounds: `max_reached` |
| `workflow` | The other run is done. It is a run of its own, on the same release and in the same case. Lists call it by the [key of its own workflow](#a-run-for-each-of-many) | The other run failed. Runs inside runs go 5 levels deep, then: `too_deep` |
| `end` | Always: the run ends here with `result`, as `done` or `failed` | |

An event that comes before the step waits for it is heard by nobody. Let the event start a workflow, or begin the wait beside the step that causes the event. For which event a run waits, with which key and until when, is in the [list of the runs](console.md#runs).

### A run for each of many

A step `workflow` inside of an `each` starts one run for each item, such as one for every open invoice. All of them stand in the case of the first run: they share its budgets, its deletion, and what was done once. So that people can tell them apart, lists, pages and the search call each of them by what `case.key` of its own workflow gives with its input, such as `INV-7`, with the case beside it. This is only a name. It decides nothing, and a second run may have the same one.

A run has no such name, and is called as its case, when the key says nothing of its own (`${run.id}`), is empty or cannot be calculated, when it would show something that the [area hides](content-checks.md), or when a check of the area gives no answer. The run does its work all the same. Runs from before 26 December 2026 have none either.

## When a step fails

1. `retry` gives it more attempts, only for errors where another attempt may go better and nothing was changed outside. A refusal is never tried again. For a system that takes [no more calls for now](gateway.md#when-a-system-takes-no-more-calls) the step waits by itself, for up to an hour, and that is no attempt. An action that took too long is never tried again either, because it may have happened.
2. Then `on_failure`: `continue` goes on without the result, `stop` (the usual) stops the list, and steps of its own do something first and then go on or stop. An expression that uses the result of a failed or skipped step without asking for it fails with a sentence that names the step.
3. A step that stopped the list inside of `parallel`, `each`, `repeat` or `choose` fails that step too, and its `on_failure` is asked next. So a failure goes outwards until somebody handles it.
4. When nobody does, the steps in `on_failure` of the workflow run, and the run ends as `failed`. When these steps fail too, the first failure is the one that is shown.

A person with the role operator can let the failed step of a run go again ([engine.md](engine.md#for-the-operator)). The run goes on from there, what was done stays done, and a question, a refused approval or an event is asked and waited for anew. They can also [repeat the run](repeat.md) from any step, as a new run.

## How much a run may hold

The Runtime has what a run works with in its memory, beside all other runs. So one run cannot have as much as it wants:

| | At most | What happens then |
| --- | --- | --- |
| One value: what a step takes, what it gives, all items of an `each` together, a text, the output of a workflow | 20 million characters, written as JSON. That is twice the largest answer of a business system | The step fails with `value_too_large`, before anything of the value is written |
| All that a step can use: the input of the run and what the steps before it gave | 100 million characters | The next step fails with `run_too_large`, before it does anything |

Such a failure is like every other one: `on_failure` can answer it, and it stands in the record. A step that is let go again fails again, because the values are the same. The steps of an `on_failure` may use one value more, so that they can still ask a person. An `end` always decides the case, and an action that has happened never fails because of its answer.

What to do in the package:

- Take the fields that no later step uses out of the `output` of the read or the function.
- Hand on single fields, and not the whole result of a step.
- Work on a long list with `each`, and let it give only what is needed of each item. What the steps inside gave does not count after it.
- Do a part of the work in a `workflow` of its own. Only its output counts in the run that started it.

A run at the second limit takes about 250 MB of memory. The limits are for one run. When many runs hold much at the same time, some of them [wait outside of the memory](engine.md#runs-that-hold-much) until there is room.

## When a rule must not decide

A run can wait for weeks before it comes to a rule. So a step `rule` asks at the moment of the decision, and not when the run began, whether the rule may decide:

- today, in the time zone of the area, is not before `valid.from` and not after `valid.until`. The last day counts to its end. When it is over in the release of the run, a later day that the active release gives [the same rule](map-watch.md#a-run-that-is-open-longer-than-an-entry-holds) counts;
- the release has it as `approved`, and the [map watch](map-watch.md) has not made it `outdated` since then.

Otherwise the step fails with `rule_not_in_use` and a sentence that says why, such as "It held until 2027-12-31, and it is 2028-01-15." and what helps. The rule decides nothing, `rule.decided` is not written, and a rule with `decided_by` asks nobody. `on_failure` can give the case to a person. What was decided before stays decided, also after a restart. The [gateway](gateway.md) looks once more at the rules an action rests on, and an [agent](agent-step.md) that asks a rule gets the same sentence.

In a test, the day is the one of its field `at`.

## When the data has changed

Right before an action, the gateway [reads again](observations.md) what [the action rests on](observations.md#on-what-an-action-rests), which is all that decided about it. When something is different, nothing is written, and the run goes back:

1. The step that read it is done once more, also when it had failed after that and the run went on without it. So is each step that took something else from it than it would get now, and the action. A condition that turns out otherwise takes the other branch, or the run ends at an `end` that it had passed before.
2. **Every other step keeps its result.** Nobody gets the same question twice, and an event is not waited for a second time. A question whose text has changed is asked again, and an approval is asked for again, because the first one was for the old data.
3. What stands beside the action comes to its end before.

A person decides, and the step fails with `data_changed`, so that its `on_failure` is asked, in these cases:

- The same action has sent the run back twice already, and the data has changed once more.
- The run has changed something outside with the old data since it was read, or because of it, also behind an `end` or a `wait` that it would decide about otherwise now: an action, an agent that did one, or a run of a workflow that can do one. Going back could mean that the case says one thing and the business system another. This also happens when the first action changes the very record that the second one rests on. Read the record again between the two.
- The data was read outside of the loop in which the action stands, or in an earlier round of it. An item or a round goes back to its own steps only, as do the steps of an `on_failure`.
- The data was read by the run that started this one. The action stands in a run of its own, which cannot go back into the other one: it fails with `data_changed`, and the step that started it with `run_failed`.

When an operator lets the failed step go again, the run goes back in the first two cases, and may do so twice more.

When a run of its own has read the data and this run acts with its output, the step of kind `workflow` is the one that is done once more: it starts a new run. When something in that run can act, a person decides first.

## What a step hands on

What stands in the `with` of a step has to fit the input of the agent, the workflow, the rule, the read or the action that gets it, as if somebody started it from outside: a field that is needed is there, a text is not too long, an amount is not above its `maximum`. The [check of the package](checks.md) sees what does not fit in the file, and the run sees what does not fit in the values. Then the step fails before anybody gets anything, with the code `input` (of a read or an action: `bad_input`), and its `on_failure` is asked. Of a [hidden value](content-checks.md), the true one is compared. A field that is needed and may be null (`nullable: true`) gets `null` when there is no value.

## The time of a run

`deadline` of the workflow counts from the moment the case was taken. When it is over, no further step begins, whoever was asked is asked no longer, and the run ends as `overdue` after the steps of its `on_failure`, which have no time limit. An action that is at the business system at that moment is not cut off: its result is read and recorded.

## Cancel

A cancel ends the run at once: no step begins, open questions and approvals disappear from the inbox, the runs that it started are canceled too, and the record gets its last event. An action that is at the business system comes to its end there, and the ledger knows it. A call of a model is broken off, and [the record says what it has cost](stops.md#a-call-of-a-model). What it has done in other systems stays there, and [the page of the run says what that is and what is missing](stops.md#a-run-that-ends-in-the-middle).

## What a page and the record show

- Each step has a key: its id, and in a loop the number of the item or the round. `book/3/2` is the step `book` in the second round of the third item.
- A step that is done again because the data had changed has a key of its own each time: `book/back-1`, or `book/3/back-1` in the third item. The step from which the run went back is `canceled` with the code `data_changed`, and so are the steps around it. The problem names the steps that are read again in `readAgain`.
- The rows of the steps and the events of the [record](record.md) are written in the same transaction: `step.started`, `step.finished` with `done`, `failed`, `skipped` or `canceled`, and `rule.decided` with the row that decided.
- A run is `paused` while it waits at a [stop](stops.md) of a person.
- A run is `waiting` when every open step waits for a person, an event, a time, an action worker or another run. An agent that waits for an approval of its own action, or for a worker, does not count as waiting.
- When a person lets a failed step go again, it and the steps around it are at work once more, with a row and a `step.started` of their own for this attempt. So the run is `waiting` again when a question is asked anew.
- What the run did because that step had failed does not count any more. When the step fails once more, the steps of `on_failure` are done anew, each with a key of its own such as `tell/back-1`: a person is asked again, with the words for the new failure, an agent begins again, and a workflow is started again. The first question, its answer and the first run stay as they are. An action that has happened does not happen a second time.
- What agents cost is added to their step and to the run in the transaction that writes the call into the record, and nowhere else. So a run shows what it has cost so far while its agent works, a canceled one shows what it cost until then, and all pages have the sum of the record, to the last digit. The cost of a run inside a run is with that one. A `budget` of the workflow counts for both ([teams](teams.md#one-budget)).

## When a person stops something

Before a step begins, and before each new attempt of an approved action, the run asks whether a person has stopped it, its workflow, its agent, its tool or the area. If so, it waits there and begins nothing, and goes on by itself when the stop is taken away. [stops.md](stops.md) has the rest.

## Stops of the process

After a stop, the run goes on from the step at which it was. A step that was done and not written down is done again; for an action the gateway and its ledger see to it that it happens once. What was written down first is what the next steps read, so a read that gives something else the second time changes nothing.

## For developers

```ts
import { cancelRun, PROGRAM, registerInterpreter, type RunStart } from '@nexgile/agent-runtime/interpreter'
import { StoredEventWaits, StoredInnerRuns, StoredJournal } from '@nexgile/agent-runtime/runs'
import { MemoryWorkflows } from '@nexgile/agent-runtime/testing'
```

- `next.ts` decides which steps begin. It has no clock, no input and no output, and the scope test keeps it so.
- The program connects the parts in `apps/agent-runtime/src/interpreter-part.ts`: `runtime.workflows.events.tell(…)` brings an event to the runs that wait for it, and `runtime.workflows.cancel(…)` ends a run.
- A release that cannot be read at the moment is read again for about a minute, then the run fails. One that is not there or does not fit fails at once (`cannot_run`). That is for a run that has just begun. One that is on its way [stands still](engine.md#versions) with its questions, approvals and events, and goes on by itself when its release can be opened again. A run of a draft fails.
- Runs begin in one place, [starts.md](starts.md). In a test: write the row of the run in the state `queued` first, with `deadline_at`, then `engine.start({ runId, program: PROGRAM, input })`, with a `RunStart` as the input.
- `MemoryWorkflows` plays a workflow with everything in memory and a clock that jumps, for tests of packages and of this folder.
- A change that gives an open run other steps, another order of waits or another meaning of a result needs a new name for new runs, with the old program beside it. A step more, with a key of its own, does not. So there is `workflow@1` beside `workflow@2`: a run that began under it asks its conditions about the sign of a hidden value, because it may have gone on by that already.

| Tests | What they show |
| --- | --- |
| `src/interpreter/__tests__` | Every kind with success, failure, skip, cancel and a stop at each place; 1,000 made-up workflows against a second, plain reading of their steps; 100 of them with a stop after every step; 750 whose data changes before the actions, against a run that read at once what the first one read at last; 400 in which each read once gives another answer, and every action that this changes has to rest on that read |
| `src/runs/__tests__` | The same on the real engine and PostgreSQL, with the process ending again and again, retries by a person, cancels, approvals and events; 100 made-up workflows whose failed steps go again, too early or after a repair, until nothing fails any more, and each time the run stands where it would have stood had this one thing worked at once |
| `bun test ./packages/agent-runtime/src/interpreter` | No database is needed |
| `TEST_DATABASE_URL=… bun run test:platform agent-runtime/src/runs` | Needs a PostgreSQL of the machine |

Measured on 25 December 2026 on a machine with 4 cores and Linux:

| What | Time |
| --- | --- |
| The interpreter's own time for 200 steps without a wait | 18 to 37 milliseconds |
| 200 steps one after the other, with the engine, the rows and the record in PostgreSQL on the same machine | 1.5 to 2.1 seconds |
| `each` over 1,000 items, 10 at once, with the same | 7 seconds |
