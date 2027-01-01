---
page_title: "nexgile_plugin_rules Resource - nexgile"
subcategory: "Rules"
description: |-
  Which plugins may be used: all, only those of the list, or none.
---

# nexgile_plugin_rules (Resource)

Which plugins may be used: all, only those of the list, or none.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write` and `settings_protected:write`: the page asks people to sign in again for this.

## Example Usage

```terraform
# Only plugins of the list are used, each with the files that somebody took over.
resource "nexgile_plugin_rules" "this" {
  allowed = "list"
}
```

## Schema

### Optional

- `allowed` (String) `all`: every plugin but for the forbidden ones. `list`: only plugins of the list that are allowed, recommended or for everybody. `none`: no plugin.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_plugin_rules.x org
```
