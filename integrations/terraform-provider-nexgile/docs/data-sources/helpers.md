---
page_title: "nexgile_helpers Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether agents may have helpers, and how many, as it is now.
---

# nexgile_helpers (Data Source)

Whether agents may have helpers, and how many, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_helpers" "this" {}
```

## Schema

### Read-Only

- `at_once` (Number) How many helpers an agent may have at once. 0: none.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
