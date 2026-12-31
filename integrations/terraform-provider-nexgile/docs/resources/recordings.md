---
page_title: "nexgile_recordings Resource - nexgile"
subcategory: "Rules"
description: |-
  Whether recordings are kept after they became text.
---

# nexgile_recordings (Resource)

Whether recordings are kept after they became text.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_recordings" "this" {
  enabled = false
}
```

## Schema

### Optional

- `enabled` (Boolean) Whether recordings are kept after they became text.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_recordings.x org
```
