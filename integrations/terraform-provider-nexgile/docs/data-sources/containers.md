---
page_title: "nexgile_containers Data Source - nexgile"
subcategory: "Network"
description: |-
  Whether agents may use containers in a workspace, and how large these may be, as it is now.
---

# nexgile_containers (Data Source)

Whether agents may use containers in a workspace, and how large these may be, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_containers" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `disk_gb` (Number) The most disk space of the containers of a workspace, in GB.
- `id` (String) The id at the platform.
- `is_on` (Boolean) Whether agents may use containers in a workspace.
- `memory_mb` (Number) The most memory of the containers of a workspace, in MB.
- `organization_id` (String) The id of the organisation.
