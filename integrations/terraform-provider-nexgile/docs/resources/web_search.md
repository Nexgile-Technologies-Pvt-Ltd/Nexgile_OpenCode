---
page_title: "nexgile_web_search Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether agents search the web while they write specifications.
---

# nexgile_web_search (Resource)

Whether agents search the web while they write specifications.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_web_search" "this" {
  enabled = true
}
```

## Schema

### Optional

- `enabled` (Boolean) Whether agents search the web while they write specifications.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_web_search.x org
```
