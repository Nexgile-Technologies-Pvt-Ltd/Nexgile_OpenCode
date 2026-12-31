---
page_title: "nexgile_agent_limits Resource - nexgile"
subcategory: "Budgets and limits"
description: |-
  How long and how much an agent may work by itself.
---

# nexgile_agent_limits (Resource)

How long and how much an agent may work by itself.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_budgets:write`.

## Example Usage

```terraform
resource "nexgile_agent_limits" "this" {
  request_usd  = 5
  runs_day_usd = 100
  runs_at_once = 10
}
```

## Schema

### Optional

- `answers_per_person` (Number) How many answers one person gets in a day. From 1 to 100,000.
- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `answers_per_person`, `jobs_at_once`, `recovery_day_usd`, `request_usd`, `run_usd`, `runs_at_once`, `runs_day_usd` and `specs_day_usd`.
- `jobs_at_once` (Number) How many jobs of agents work at once. From 1 to 100,000.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `recovery_day_usd` (Number) What agents may spend in a day on reading old systems, in US dollars. From 0.01 to 1,000,000.
- `request_usd` (Number) What one request to an agent of the specifications may cost, in US dollars. From 0.01 to 1,000,000.
- `run_usd` (Number) What one run in the cloud may cost, in US dollars. From 0.01 to 1,000,000.
- `runs_at_once` (Number) How many runs work at once. From 1 to 100,000.
- `runs_day_usd` (Number) What runs in the cloud may cost in a day, in US dollars. From 0.01 to 1,000,000.
- `specs_day_usd` (Number) What agents may spend on specifications in a day, in US dollars. From 0.01 to 1,000,000.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_agent_limits.x org
```
