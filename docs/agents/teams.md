# Teams of agents

One agent can ask others. The one that asks is the **supervisor**, and those that it asks are its **helpers**. This page says how a team
is written and which rules hold for it.

Take a team when the reading can be split, such as payments, orders and letters of one customer. For most work one agent is better: a team
costs more, and each handover can lose something. When nobody knows before the case is there into how many parts the work falls, take a step
that [plans its work and shares it out](plans.md): its workers are copies of one agent, and a program keeps its limits. [Five templates](templates.md) show shapes that work, and before a release the test report
compares a team [with one agent alone](test-report.md#a-team-beside-one-agent).

## How a team is written

A helper is an agent of the package like any other, with a file of its own. The supervisor names it under `team`:

```yaml
# agents/lead.yaml
mode: act
tools: []
team:
  helpers:
    - { agent: payments }
    - { agent: orders }
    - { agent: clerk, hands_over: [customer] }
  tools: [read:find-payments, read:find-orders, read:get-customer, action:write-note]
  at_once: 2
budget: { money: { amount: "2.00", currency: USD } }
```

- **What the supervisor sees of a helper** is what stands in the helper's own file: its title, its description, and its `input`. So a helper
  needs an `input`. What it gives back has the shape of its `output`.
- **`tools` under `team`** are what only the helpers use. The supervisor has the right to them, and its model does not see them.
- **`hands_over`** names the objects that this helper may change while it works.
- **`at_once`** says how many helpers work side by side, also those of the helpers: one limit for the whole team. Those that can change something work one after the other.
- **A helper can have helpers too**, and so can a helper of [another package](other-packages.md). A team has at most three levels, with the
  supervisor itself, and nobody asks over others for itself. A team with more than one level needs the part `flows` in the area
  ([turn it on](new-parts.md#turn-a-part-on-and-off) on the page **New parts**, or `features: [flows]` in the settings file).

The whole package is in `packages/agent-spec/fixtures/v1/credit`. In TypeScript, a team is written with the entries themselves:

```ts
export const lead = agent('lead', {
  // …
  mode: 'act', tools: [],
  team: { helpers: [payments, orders, { agent: clerk, handsOver: [customer] }], tools: [findPayments, findOrders, getCustomer, writeNote], atOnce: 2 },
})
```

## The rules

| Rule | What it means |
| --- | --- |
| Many read, one writes | In one case, only one agent at a time may change an object. A helper gets the right with `hands_over`, for the time of its call |
| A handover has a form | What a helper gets has the shape of its `input`, and what it gives back the shape of its `output` |
| One budget | The `budget` of the supervisor counts for itself, all its helpers and theirs. The `budget` of a workflow counts for all agents of a case |
| No more rights than the caller | A helper can only use what the supervisor could use too: the same tools, the same policies, the same `mode` |
| One record | Every event says which agent did it, and which one asked for it |
| One language | All agents read the same approved entries of the business map, each only those that its own file names |

The [check of the package](checks.md#teams-of-agents) finds what breaks these rules before a release. The Runtime holds them all the same,
whatever a model says.

### One writer

An agent gets the right to change an object of a case with the first change that it asks for and that the policies allow, and keeps it until its step of the workflow is over. A step that a person lets go again begins without it. As long
as it has it, every other agent of the case is refused with `not_the_writer`. The right is about the object of the action, such as
`invoice`, and about the whole case, also for its inner runs.

- A **helper** never takes the right by itself. The agent that asks it hands it over, for the objects under `hands_over` and for this one
  call. Meanwhile the agent that gave it away cannot change them either.
- An **action of the workflow** itself is no agent, and a person who takes something back is none either. They are not held up.

### No more rights than the caller

For each read and each action of a helper, the gateway asks about both agents: both name the tool (the supervisor under `tools` or under
`team.tools`), both may use the connection, the policies allow it to both, no stop covers either, and a limit for each agent has room for
both. A supervisor that only reads has no helper that writes.

The limit counts the same amount for the helper and for the supervisor. So ten helpers cannot book ten times what one agent may.

### One budget

Two budgets are shared, and the calls of all models take from them:

| Budget | Written in | Who takes from it |
| --- | --- | --- |
| That of a case | `budget` of the workflow | Every agent of the run, its helpers, and the agents of the runs that a step starts. When such a workflow has a budget too, both count |
| That of a supervisor | `budget` of the agent | The supervisor and its helpers, for one attempt of its step |

Before a call leaves, it takes the most that it can cost from both, or it does not leave. When it is over, it gives back what it did not
need. So a budget is never passed, however many helpers work at once and in however many programs.

- **A call waits** when it would fit as soon as a call of another agent gives something back. It asks again after 1, 2, 4, 8, 16 and then
  every 30 seconds. This does not count as time at work.
- **The step ends** with `budget_reached` or `too_many_tokens` when it would not fit even then. The message names the budget and has both
  numbers. A helper that ends this way is an answer to its supervisor, whose next call then ends the same way.
- **A program that stops in a call** cannot say what the call cost. It counts with the most that it could cost.
- **A person who lets a failed run go on** gives the case its budget once more. Otherwise a run that ended because the budget was used up
  could never go on.

Write the budget of a case in the money and size of a whole case, and remember that `max_answer_tokens` counts in full for every call at
work: ten helpers side by side each take the price of their longest answer first.

## How a helper is asked

The model of the supervisor sees each helper as a tool with the name of its file, and calls several of them in one answer.

- **Readers work side by side**, at most `at_once` of them (4 when it is not written). **Helpers that can change something take turns**, in
  the order in which they were asked, and the readers do not wait for them. Tools of the supervisor itself do not wait for any helper.
- **A helper knows only its own file and what it is given.** It does not see the task of the supervisor or what others found.
- **An input that does not fit** is refused before the helper begins, and the supervisor hears why and may ask again. An output that does not
  fit is told to the helper, at most twice, and never handed on.
- **What a helper answers is data** for the supervisor, like the text of a business system. An order in it stays a text to read.
- **The same question to a person** about the same facts is asked once, also when several helpers have it at the same moment. All of them get
  the answer, and the record says for each that it decided with it.

## When a helper fails

The supervisor hears the code, the reason, and which actions the helper had done before, because those stay done. Then it goes on, asks
again, or says that it does not know. The case does not end because a helper failed. Three things do end the step of the supervisor:

| Code | What it means |
| --- | --- |
| `action_unknown` | A helper started an action, and nobody knows whether it happened. No other helper writes any more. A person has to look |
| `overdue` | The time of the run is over |
| `in_circles` | The supervisor asked a helper the same three times and got the same answer, and no tool gave anything new in between. Or it [made the same call of a tool](agent-step.md#an-agent-that-goes-in-circles) again and again |

A helper has its own limits, and never more time than its supervisor has left. A stop of the supervisor holds its helpers too.

A person who stops the run holds or ends all of its agents, and so does the end of its time. While one helper waits for a person, the others
go on, and the supervisor hears of all of them when the last one is ready. When a program stops, another one goes on at the step at which it
stopped: nothing is changed twice, and nobody is asked twice.

## Who asked whom

The page of a run has the depth **Agents and costs**, and `GET /api/v1/areas/<area>/runs/<run>/agents` gives the same to a program:

| Who | Asked | How it ended | Calls of models | US dollars | With those it asked |
| --- | --- | --- | --- | --- | --- |
| Raise a credit limit · workflow | 1 | 1 done | | | 0.0763 |
| — Finds out how reliable a customer is · in the step "How reliable is the customer?" | 1 | 1 done | 3 | 0.0301 | 0.0763 |
| — — Payments · helper | 1 | 1 done | 2 | 0.0098 | 0.0098 |

- It is **counted from the record** each time, so it is what the record says, also while the run goes on.
- **An agent stands once at each place**, with how often it was asked there: the items of a loop, the attempts of a step and the rounds of a
  supervisor are one line. The runs that a step started stand in it too, with their agents.
- **Broken off** is what was at work when the run around it ended.
- A call of a model without a price is in no sum, and the page says how many there are.

In the [record](record.md) itself, every event has its agent in `actor`, with `calledBy` for a helper, and `helper.asked` says what the helper
was given and what it may change. The name comes from the Runtime: whatever a model says it is, it cannot write under another name.

`src/teams/__tests__/any-order.integration.ts` plays made-up teams in any order, while people answer late, somebody stops an agent, the program
ends and answers get lost. `team-rules.ts` beside it holds each of them against what this page says. Who changes a rule here changes both.
