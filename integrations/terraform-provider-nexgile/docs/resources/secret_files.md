---
page_title: "nexgile_secret_files Resource - nexgile"
subcategory: "Rules"
description: |-
  Whether a file that holds a secret is refused.
---

# nexgile_secret_files (Resource)

Whether a file that holds a secret is refused.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_secret_files" "this" {
  enabled = true
}
```

## Schema

### Optional

- `enabled` (Boolean) Whether a file that holds a secret is refused.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_secret_files.x org
```
