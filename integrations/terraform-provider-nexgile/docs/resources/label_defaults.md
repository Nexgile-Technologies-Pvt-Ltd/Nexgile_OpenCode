---
page_title: "nexgile_label_defaults Resource - nexgile"
subcategory: "Rules"
description: |-
  What holds for a file without a label.
---

# nexgile_label_defaults (Resource)

What holds for a file without a label.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_label_defaults" "this" {
  default_rule           = "search_only"
  every_confluence_label = true
}
```

## Schema

### Optional

- `default_rule` (String) What holds for a label without a rule. One of `no_copy`, `search_only` or `allow`.
- `every_confluence_label` (Boolean) Whether every label of a page in Confluence counts, and not only one that speaks of confidentiality.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_label_defaults.x org
```
