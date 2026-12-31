---
page_title: "nexgile_shared_chats Resource - nexgile"
subcategory: "Network"
description: |-
  How far people may share a single chat with others of the organisation: to read, to write in, or not at all.
---

# nexgile_shared_chats (Resource)

How far people may share a single chat with others of the organisation: to read, to write in, or not at all.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write`.

## Example Usage

```terraform
resource "nexgile_shared_chats" "this" {
  most = "read"
}
```

## Schema

### Optional

- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `most` (String) What a chat can be shared for at most: `nobody` (not at all), `read` or `write`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_shared_chats.x org
```
