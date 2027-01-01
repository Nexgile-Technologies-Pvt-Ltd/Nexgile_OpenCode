---
page_title: "nexgile_automation_pause Resource - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Whether all automations are paused.
---

# nexgile_automation_pause (Resource)

Whether all automations are paused.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_workspaces:write`.

## Example Usage

```terraform
# `true` stops every automation of the organisation, until it is `false` again.
resource "nexgile_automation_pause" "this" {
  is_paused = false
}
```

## Schema

### Optional

- `is_paused` (Boolean) Whether all automations are paused.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_automation_pause.x org
```
