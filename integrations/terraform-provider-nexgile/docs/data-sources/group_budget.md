---
page_title: "nexgile_group_budget Data Source - nexgile"
subcategory: "Budgets and limits"
description: |-
  Budgets of groups, as it is now.
---

# nexgile_group_budget (Data Source)

Budgets of groups, as it is now, whoever made it. The token needs the scope `settings_budgets:read`.

## Example Usage

```terraform
data "nexgile_group_budget" "x" {
  id = "…"
}
```

## Schema

### Required

- `id` (String) The id at the platform.

### Read-Only

- `amount_usd` (Number) How much, in US dollars.
- `details` (Any) What the platform says besides, and nobody can set.
- `group_id` (String) The id of the group.
- `owner_id` (String) The id of the person who looks after it and is asked first when somebody needs more.
- `period` (String) How long the amount lasts; then it begins again.
- `share` (String) One amount that the people of the group share, or one for each of them.
- `warn_percent` (Number) From how many percent on people are warned.
- `work` (String) For which kind of work.
