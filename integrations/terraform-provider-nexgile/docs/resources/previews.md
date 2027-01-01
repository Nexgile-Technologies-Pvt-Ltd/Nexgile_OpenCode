---
page_title: "nexgile_previews Resource - nexgile"
subcategory: "Network"
description: |-
  How far people may share an app that runs in a workspace.
---

# nexgile_previews (Resource)

How far people may share an app that runs in a workspace.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write`.

## Example Usage

```terraform
resource "nexgile_previews" "this" {
  owners  = "org"
  editors = "people"
  days    = 7
}
```

## Schema

### Optional

- `days` (Number) After how many days a shared address ends at the latest. From 1 to 7.
- `editors` (String) How far its editors may share it. One of `nobody`, `workspace`, `people`, `org` or `public`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `owners` (String) How far the owner of a workspace may share an app that runs there. One of `nobody`, `workspace`, `people`, `org` or `public`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_previews.x org
```
