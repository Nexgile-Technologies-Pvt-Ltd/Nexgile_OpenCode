# Teams of agents

One agent can ask others. The one that asks is the **supervisor**, and those that it asks are its **helpers**. This page says how a team
is written and which rules hold for it.

Take a team when the reading can be split, such as payments, orders and letters of one customer. For most work one agent is better: a team
costs more, and each handover can lose something.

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
- **`at_once`** says how many helpers work side by side. Those that can change something work one after the other.
- **A team has one level.** A helper has no helpers.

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
| One budget | The `budget` of the supervisor counts for itself and all its helpers. The `budget` of a workflow counts for all agents of a case |
| No more rights than the caller | A helper can only use what the supervisor could use too: the same tools, the same policies, the same `mode` |
| One record | Every event says which agent did it, and which one asked for it |
| One language | All agents read the same approved entries of the business map, each only those that its own file names |

The [check of the package](checks.md#teams-of-agents) finds what breaks these rules before a release. The Runtime holds them all the same,
whatever a model says.

### One writer

An agent gets the right to change an object of a case with the first change that it asks for and that the policies allow, and keeps it until its step of the workflow is over. As long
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

**The Runtime does not run a team yet.** It refuses a release with a `team` or with a `budget` of a workflow, and says so, until it can keep
all six rules (TMS-1, issue #1428).
