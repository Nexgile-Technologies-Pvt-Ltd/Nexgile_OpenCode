---
page_title: "nexgile_cowork_specs Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether agents in a workspace see the specifications, as it is now.
---

# nexgile_cowork_specs (Data Source)

Whether agents in a workspace see the specifications, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_cowork_specs" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether agents in a workspace see the specifications.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
