---
page_title: "nexgile_containers Resource - nexgile"
subcategory: "Network"
description: |-
  Whether agents may use containers in a workspace, and how large these may be.
---

# nexgile_containers (Resource)

Whether agents may use containers in a workspace, and how large these may be.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write`.

## Example Usage

```terraform
resource "nexgile_containers" "this" {
  is_on     = true
  memory_mb = 4096
}
```

## Schema

### Optional

- `disk_gb` (Number) The most disk space of the containers of a workspace, in GB. From 2 to 200.
- `is_on` (Boolean) Whether agents may use containers in a workspace.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `memory_mb` (Number) The most memory of the containers of a workspace, in MB. From 512 to 16,384.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_containers.x org
```
