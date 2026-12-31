---
page_title: "nexgile_ai_use Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether the organisation uses AI at all.
---

# nexgile_ai_use (Resource)

Whether the organisation uses AI at all.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_ai_use" "this" {
  uses_ai = true
}
```

## Schema

### Optional

- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `uses_ai` (Boolean) Whether the organisation uses AI at all.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_ai_use.x org
```
