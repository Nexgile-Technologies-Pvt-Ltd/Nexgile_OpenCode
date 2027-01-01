---
page_title: "nexgile_automation_pause Data Source - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Whether all automations are paused, as it is now.
---

# nexgile_automation_pause (Data Source)

Whether all automations are paused, as it is now, whoever made it. The token needs the scope `settings_workspaces:read`.

## Example Usage

```terraform
data "nexgile_automation_pause" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `is_paused` (Boolean) Whether all automations are paused.
- `organization_id` (String) The id of the organisation.
