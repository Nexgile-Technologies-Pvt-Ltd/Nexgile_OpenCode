---
page_title: "nexgile_messages Resource - nexgile"
subcategory: "Organisation"
description: |-
  Which messages go to the devices of people.
---

# nexgile_messages (Resource)

Which messages go to the devices of people.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_general:write`.

## Example Usage

```terraform
# What the phone and the watch show of a task: that it waits, or its last line.
resource "nexgile_messages" "this" {
  shows = "waits"
}
```

## Schema

### Optional

- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `shows` (String) What a message on a device says: `line`, what people chose, or `waits`, only that something waits.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_messages.x org
```
