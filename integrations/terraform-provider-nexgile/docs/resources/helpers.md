---
page_title: "nexgile_helpers Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether agents may have helpers, and how many.
---

# nexgile_helpers (Resource)

Whether agents may have helpers, and how many.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_helpers" "this" {
  at_once = 4
}
```

## Schema

### Optional

- `at_once` (Number) How many helpers an agent may have at once. 0: none. From 0 to 4.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_helpers.x org
```
