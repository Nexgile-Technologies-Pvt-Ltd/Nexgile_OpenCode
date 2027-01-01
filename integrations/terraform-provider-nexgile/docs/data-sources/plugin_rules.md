---
page_title: "nexgile_plugin_rules Data Source - nexgile"
subcategory: "Rules"
description: |-
  Which plugins may be used: all, only those of the list, or none, as it is now.
---

# nexgile_plugin_rules (Data Source)

Which plugins may be used: all, only those of the list, or none, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_plugin_rules" "this" {}
```

## Schema

### Read-Only

- `allowed` (String) `all`: every plugin but for the forbidden ones. `list`: only plugins of the list that are allowed, recommended or for everybody. `none`: no plugin.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
