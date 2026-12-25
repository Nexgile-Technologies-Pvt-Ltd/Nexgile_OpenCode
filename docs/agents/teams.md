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

The [check of the package](checks.md#teams-of-agents) finds what breaks these rules before a release.

**The Runtime does not run a team yet.** It refuses a release with a `team` or with a `budget` of a workflow, and says so, until it can keep
all six rules (TMS-1, issue #1428).
