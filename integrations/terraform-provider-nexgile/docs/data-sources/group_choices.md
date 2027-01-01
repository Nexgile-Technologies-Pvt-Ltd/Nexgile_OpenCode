---
page_title: "nexgile_group_choices Data Source - nexgile"
subcategory: "Budgets and limits"
description: |-
  In which of their groups the use of a person counts: all that there are.
---

# nexgile_group_choices (Data Source)

In which of their groups the use of a person counts: all that there are, by their names. The token needs the scope `settings_budgets:read`.

## Example Usage

```terraform
data "nexgile_group_choices" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
