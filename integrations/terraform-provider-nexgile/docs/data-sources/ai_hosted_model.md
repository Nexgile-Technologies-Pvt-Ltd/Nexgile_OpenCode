---
page_title: "nexgile_ai_hosted_model Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether the model that comes with the platform is offered, as it is now.
---

# nexgile_ai_hosted_model (Data Source)

Whether the model that comes with the platform is offered, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_ai_hosted_model" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether the model that comes with the platform is offered.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
