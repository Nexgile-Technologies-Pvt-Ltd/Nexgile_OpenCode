---
page_title: "nexgile_group_budgets Data Source - nexgile"
subcategory: "Budgets and limits"
description: |-
  Budgets of groups: all that there are.
---

# nexgile_group_budgets (Data Source)

Budgets of groups: all that there are, by their names. The token needs the scope `settings_budgets:read`.

## Example Usage

```terraform
data "nexgile_group_budgets" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
