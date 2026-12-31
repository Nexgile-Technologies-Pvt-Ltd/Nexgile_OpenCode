---
page_title: "nexgile_network Resource - nexgile"
subcategory: "Network"
description: |-
  The hosts that workspaces may reach.
---

# nexgile_network (Resource)

The hosts that workspaces may reach.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write`.

## Example Usage

```terraform
resource "nexgile_network" "this" {
  allowed_hosts = ["packages.example.com", "*.example.org"]
}
```

## Schema

### Optional

- `allowed_hosts` (Set of String) The hosts that workspaces may reach, such as `packages.example.com` or `*.example.org`. At most 200.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_network.x org
```
