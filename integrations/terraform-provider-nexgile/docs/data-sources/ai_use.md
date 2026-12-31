---
page_title: "nexgile_ai_use Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether the organisation uses AI at all, as it is now.
---

# nexgile_ai_use (Data Source)

Whether the organisation uses AI at all, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_ai_use" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `uses_ai` (Boolean) Whether the organisation uses AI at all.
