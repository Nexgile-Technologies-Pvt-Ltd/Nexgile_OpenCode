---
page_title: "nexgile_group_choice Data Source - nexgile"
subcategory: "Budgets and limits"
description: |-
  In which of their groups the use of a person counts, as it is now.
---

# nexgile_group_choice (Data Source)

In which of their groups the use of a person counts, as it is now, whoever made it. The token needs the scope `settings_budgets:read`.

## Example Usage

```terraform
data "nexgile_group_choice" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `group_id` (String) The id of the group in which the use of the person counts. Empty: it follows from the budgets.
