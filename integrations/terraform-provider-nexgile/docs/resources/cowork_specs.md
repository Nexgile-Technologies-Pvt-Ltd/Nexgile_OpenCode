---
page_title: "nexgile_cowork_specs Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether agents in a workspace see the specifications.
---

# nexgile_cowork_specs (Resource)

Whether agents in a workspace see the specifications.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_cowork_specs" "this" {
  enabled = true
}
```

## Schema

### Optional

- `enabled` (Boolean) Whether agents in a workspace see the specifications.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_cowork_specs.x org
```
