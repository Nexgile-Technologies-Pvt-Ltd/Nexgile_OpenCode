---
page_title: "nexgile_ssh_access Data Source - nexgile"
subcategory: "Network"
description: |-
  Whether people may reach their workspaces from their own computer with SSH, and with which keys, as it is now.
---

# nexgile_ssh_access (Data Source)

Whether people may reach their workspaces from their own computer with SSH, and with which keys, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_ssh_access" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `is_on` (Boolean) Whether people may reach their workspaces with SSH, and bring ports of them to their computer.
- `organization_id` (String) The id of the organisation.
- `own_keys` (Boolean) Whether they may do that with SSH keys of their own, and not only with those that the `nexgile` program makes.
