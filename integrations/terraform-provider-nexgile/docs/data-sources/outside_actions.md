---
page_title: "nexgile_outside_actions Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  What an automation may do outside of the organisation, as it is now.
---

# nexgile_outside_actions (Data Source)

What an automation may do outside of the organisation, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_outside_actions" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `kinds` (Set of String) What an automation may do outside of the organisation.
- `organization_id` (String) The id of the organisation.
