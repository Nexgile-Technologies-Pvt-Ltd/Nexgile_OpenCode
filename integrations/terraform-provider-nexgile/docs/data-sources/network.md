---
page_title: "nexgile_network Data Source - nexgile"
subcategory: "Network"
description: |-
  The hosts that workspaces may reach, as it is now.
---

# nexgile_network (Data Source)

The hosts that workspaces may reach, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_network" "this" {}
```

## Schema

### Read-Only

- `allowed_hosts` (Set of String) The hosts that workspaces may reach, such as `packages.example.com` or `*.example.org`.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
