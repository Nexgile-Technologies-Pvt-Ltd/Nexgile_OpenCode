---
page_title: "nexgile_agent_limits Data Source - nexgile"
subcategory: "Budgets and limits"
description: |-
  How long and how much an agent may work by itself, as it is now.
---

# nexgile_agent_limits (Data Source)

How long and how much an agent may work by itself, as it is now, whoever made it. The token needs the scope `settings_budgets:read`.

## Example Usage

```terraform
data "nexgile_agent_limits" "this" {}
```

## Schema

### Read-Only

- `answers_per_person` (Number) How many answers one person gets in a day.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `jobs_at_once` (Number) How many jobs of agents work at once.
- `organization_id` (String) The id of the organisation.
- `recovery_day_usd` (Number) What agents may spend in a day on reading old systems, in US dollars.
- `request_usd` (Number) What one request to an agent of the specifications may cost, in US dollars.
- `run_usd` (Number) What one run in the cloud may cost, in US dollars.
- `runs_at_once` (Number) How many runs work at once.
- `runs_day_usd` (Number) What runs in the cloud may cost in a day, in US dollars.
- `specs_day_usd` (Number) What agents may spend on specifications in a day, in US dollars.
