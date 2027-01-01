---
page_title: "nexgile_ssh_access Resource - nexgile"
subcategory: "Network"
description: |-
  Whether people may reach their workspaces from their own computer with SSH, and with which keys.
---

# nexgile_ssh_access (Resource)

Whether people may reach their workspaces from their own computer with SSH, and with which keys.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write`.

## Example Usage

```terraform
resource "nexgile_ssh_access" "this" {
  is_on    = true
  own_keys = true
}
```

## Schema

### Optional

- `is_on` (Boolean) Whether people may reach their workspaces with SSH, and bring ports of them to their computer.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `own_keys` (Boolean) Whether they may do that with SSH keys of their own, and not only with those that the `nexgile` program makes.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_ssh_access.x org
```
