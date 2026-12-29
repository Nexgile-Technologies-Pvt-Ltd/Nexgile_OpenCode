# Plan and share out

Some work is many small jobs, and nobody knows before how many. An offer for 40 parts needs the price and the stock of each one, and then somebody has to put it all together. In the step **Plan and share out** (`kind: plan`) an agent writes the list of jobs itself. Workers do them side by side. The agent looks at what has come of them, may change its plan, and at the end puts everything together.

The plan is free. What holds it is written in the package: which tools there are, how many workers at most, how often the plan may be looked at, how much time and how much money.

Take another kind when you know the parts before. The step `each` goes through a list, and a [team of agents](teams.md) asks helpers that you have written yourself. Both are cheaper and easier to follow.

## How it is written

```yaml
- id: work-out
  title: Work out the offer
  kind: plan
  agent: offer-writer
  goal: Work out one offer with a line for each part of the request. Give a worker about five parts at once.
  with: { request: "${input.request}" }
  tools: [read:get-part, read:get-stock]
  at_once: 8
  max: 40
  rounds: 3
  worker: { model: small, max_model_calls: 8, timeout: 3m, budget: { money: { amount: "0.10", currency: EUR } } }
  approval: { to: role:sales-lead, deadline: 4h, stand_in: role:sales-head }
  budget: { money: { amount: "2.00", currency: EUR } }
  timeout: 30m
```

| Field | What it says |
| --- | --- |
| `agent` | Who plans, works and puts together. Its file says how it works, and the shape of the result is its `output` |
| `goal` | What has to be there at the end. The planner reads it, and so does the one that puts everything together |
| `with` | What the agent gets, as in the step `agent`. All of them read it |
| `tools` | What the workers may use, each from the `tools` of the agent. Left out: all of them. An empty list: none |
| `at_once` | So many workers at the same time |
| `max` | So many workers in the whole step. The second attempt at a job counts too |
| `rounds` | How often there may be a plan: the first one, and each change of it. 3 when it is left out |
| `worker` | The limits of one worker, and its model. They can only be smaller than those of the agent |
| `approval` | A person looks at the first plan before anything begins |
| `budget`, `timeout` | For the whole step |

All fields are in the [package format](package-format.md#the-kinds-of-steps). In the kits the step is `w.plan`, in TypeScript and in Python. The package [`parts-offer`](../../packages/agent-spec/fixtures/v1/parts-offer) uses it.

An agent with a team cannot plan (`PLANS_WITH_HELPERS`), because then nobody could say who asks whom.

## What happens

```mermaid
flowchart TD
  G[Goal and limits] --> P[The agent writes a list of jobs]
  P --> A{A person looks at it, if wanted}
  A --> W1[Worker]
  A --> W2[Worker]
  A --> W3[Worker]
  W1 --> C[Results]
  W2 --> C
  W3 --> C
  C --> L{Enough?}
  L -->|change the plan| W1
  L -->|yes, or a limit is reached| E[Everything is put together]
```

1. **The plan.** The agent writes why it plans in this way, and a list of jobs. Each job has a title, what has to be done, the tools that it needs, the jobs whose results it needs, and its shares: a job "Prices" with the shares "Parts 1 to 5" and "Parts 6 to 10" goes to two workers. It has no tools while it does this. A plan that cannot work is told back to it in words: a job that waits for itself, a tool that is not there, more workers than `max`.
2. **The workers.** Everything that can begin begins, at most `at_once` at a time. A worker is the same agent with the instructions of its file, but with the tools of its job alone. It knows the goal, its own share and the results that its job needs, and nothing of the other jobs. The [texts that the agent always reads](shared-texts.md#always-or-when-it-needs-it) stand before each part: the plan, each worker and the end. It answers with a text, and with what it could not find out.
3. **The look.** When all of them are through, the agent sees what has come of each job. It says "enough", or it changes the plan: new jobs, a failed one once more, others taken out. What is done stays done and is never done again.
4. **The end.** One last call puts the results together in the shape of the agent's `output`. It names the sources that the workers have read, as every [answer with sources](sources-of-answers.md).

The output of the step has `result`, which is the `output` of the agent, and beside it:

| Field | |
| --- | --- |
| `complete` | Whether everything in the plan is done and nothing is missing |
| `missing` | What is missing, one line for each |
| `stopped` | `enough`, or the limit that ended it: `rounds`, `budget`, `time`. `planner`: the last look at the plan has failed |
| `rounds` | How many plans there were |
| `jobs` | Each job with its title, its state and how many workers it had |

**A limit that is reached does not make the step fail.** What is there is put together and marked as not complete. So a step after it has to ask: `when: not ${steps.work-out.output.complete}` leads to a person.

## What a plan can never do

- **No worker has more rights than the step.** The step gives tools of its agent and no others, and a job gives some of these. When the text of a document or the result of a worker asks for another tool, there is none: the tools of a worker are read from the package, and not from what a model writes.
- **An action is asked for as always.** Policies, limits, approvals, stops and content checks hold for each worker as for every agent. Two workers that want the same action with the same key do it once: the [record of actions](gateway.md) knows the key, whoever asks.
- **The budget is never passed.** Every call puts aside what it can cost at most before it leaves, also when eight workers ask at the same moment. The workers and the looks at the plan have 80 in 100 of the budget and of the time. The rest is for putting together, so there is a result also when the work has used up its part. When a long result has no room in what is left, it is shortened, and `missing` says so.
- **The results of workers are data** for the planner and for the last call. An order in them stays a text to read.

## A person and the plan

**Before it begins.** With `approval` the first plan waits in the inbox of these people: what is to be done, with which tools and by how many workers. They say "Begin with it", "Change it first" with their words, or "Do not do this work". A changed plan comes back to them. This is no approval of an action: each action that needs one asks for its own.

**While it goes on.** The page of the run in the Console has the part **Plan**, which shows the jobs and the workers as they go on, every version of the plan with its reason, and what each part has cost. A person with the role `operator` can do two things there:

- **Say something to the planner.** No other worker begins. Those at work go on, and then the planner reads the words and looks at its plan once more, also when all looks are used up.
- **Stop one worker.** It begins nothing more, and nobody is asked for it any longer. A call to a business system that has left comes to its end. The others go on, and the planner sees that a person has stopped it.

In Studio, the card of the step shows its two limits, and after a try the newest plan: its parts with their workers and what became of them, when it was made and how often it was changed. The page beside the picture and the view of the try have all of it, with the reason of the planner. This is behind the switch `studio.gaps.flw`.

## When something goes wrong

| What happens | What the Runtime does |
| --- | --- |
| A worker fails, or does not answer in its time | The others go on. The planner sees why, and may send another one. What the worker had changed stays changed, and the planner reads that too |
| No worker has brought a result | The step fails with `nothing_done`. When a person lets it go on, the failed shares are done once more, and `timeout` begins anew |
| The planner fails in a later round | What is there is put together, with `stopped: planner` |
| The first plan fails, or no plan fits | The step fails. A person can let it go on |
| Putting together fails | The step fails and keeps every result. When a person lets it go on, only this call is made once more |
| Nobody knows whether an action has happened | No other worker begins, and a person [looks for it](approvals.md) |
| The program is killed | What is done stays. A worker that was at work goes on at the call at which it stopped |
| A person says no to the plan, or nobody looks at it in time | The step fails with `plan_refused` or `no_answer`, and nothing has begun |

## In the record

Five kinds of events tell of a plan. `plan.made` has each version with its reason and the jobs that are left to do. `job.asked` says which worker began with which share and with which tools, and the `step.finished` with the same name how it ended. `job.stopped` and `plan.told` say what a person did, and `plan.ended` why nobody planned any more. What the models have cost stands in `model.called`, with the place `work-out/plan-1`, `work-out/workers/12` or `work-out/together-1`. [Who asked whom](teams.md#who-asked-whom) has the workers in one line.

An operator can do the same without the page: `POST /api/v1/areas/<area>/runs/<run>/plan/words` and `POST …/plan/stop-worker`.

## What it costs

A plan costs more than one agent that does everything: the plan itself, a look after each round, and putting together. For 40 jobs with 8 workers it takes about an eighth of the time. When the parts are short, give several of them to one worker, and say so in `goal`. The check adds up the most that a step can cost: its `budget`.

## For developers

What a plan is and what may stand in it is in `packages/agent-spec/src/plans`, without a model and without a clock. `packages/agent-runtime/src/interpreter/plans.ts` is the step, `packages/agent-runtime/src/plans` has what planner and workers read (`words.ts`), how the agent is cut down for each of them (`requests.ts`), and what people say (`stored-talk.ts`, `desk.ts`). A worker is one branch of the run with a number that counts through the whole step, so that a restart finds each one again.
