---
page_title: "nexgile_published_pages Resource - nexgile"
subcategory: "Network"
description: |-
  How far people may publish what was made in a workspace, for how long, and whether a published page may ask a model.
---

# nexgile_published_pages (Resource)

How far people may publish what was made in a workspace, for how long, and whether a published page may ask a model.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write`.

## Example Usage

```terraform
resource "nexgile_published_pages" "this" {
  reach = "org"
  days  = 30
}
```

## Schema

### Optional

- `asks_model` (Boolean) Whether a published page may ask a model with the budget of whoever published it.
- `days` (Number) After how many days a published page ends at the latest. From 1 to 365.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `reach` (String) How far people may publish a page that was made in a workspace. One of `nobody`, `people`, `org` or `link`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_published_pages.x org
```
