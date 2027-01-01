---
page_title: "nexgile_budget Data Source - nexgile"
subcategory: "Budgets and limits"
description: |-
  Budgets of the organisation and of single people, as it is now.
---

# nexgile_budget (Data Source)

Budgets of the organisation and of single people, as it is now, whoever made it. The token needs the scope `settings_budgets:read`.

## Example Usage

```terraform
data "nexgile_budget" "x" {
  id = "…"
}
```

## Schema

### Required

- `id` (String) The id at the platform.

### Read-Only

- `amount_usd` (Number) How much, in US dollars. Empty, for one person: no limit.
- `details` (Any) What the platform says besides, and nobody can set.
- `period` (String) How long the amount lasts; then it begins again.
- `scope` (String) What everybody spends together, each person, or one person.
- `user_id` (String) With `person`: the id of the person.
- `warn_percent` (Number) From how many percent on people are warned.
- `work` (String) For which kind of work.
