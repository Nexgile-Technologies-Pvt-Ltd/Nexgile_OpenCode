---
page_title: "nexgile_budget_raises Data Source - nexgile"
subcategory: "Budgets and limits"
description: |-
  What people may add to their budget by themselves, as it is now.
---

# nexgile_budget_raises (Data Source)

What people may add to their budget by themselves, as it is now, whoever made it. The token needs the scope `settings_budgets:read`.

## Example Usage

```terraform
data "nexgile_budget_raises" "this" {}
```

## Schema

### Read-Only

- `amount_usd` (Number) How much, in US dollars.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `on` (Boolean) Whether people may add to their own budget once a week without asking.
- `organization_id` (String) The id of the organisation.
