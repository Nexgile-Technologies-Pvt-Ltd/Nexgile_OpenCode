---
page_title: "nexgile_own_computers Resource - nexgile"
subcategory: "Network"
description: |-
  How far people may let their own chats in the cloud use folders of their computers: to read, to write in, to run commands, or not at all.
---

# nexgile_own_computers (Resource)

How far people may let their own chats in the cloud use folders of their computers: to read, to write in, to run commands, or not at all.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write`.

## Example Usage

```terraform
resource "nexgile_own_computers" "this" {
  reach = "write"
}
```

## Schema

### Optional

- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `reach` (String) What the chats of a person may do in the folders of their own computer that they picked, at most: `off` (nothing), `read`, `write` (also change files) or `commands` (also run commands).

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_own_computers.x org
```
