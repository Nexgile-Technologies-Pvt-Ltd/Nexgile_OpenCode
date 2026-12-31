---
page_title: "nexgile_spec_template Resource - nexgile"
subcategory: "Rules"
description: |-
  The texts from which specifications and other documents begin.
---

# nexgile_spec_template (Resource)

The texts from which specifications and other documents begin. Every kind of document has one from the start.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_spec_template" "tasks" {
  type     = "spec-tasks"
  markdown = <<-EOT
    # Tasks

    - [ ] The first one
  EOT
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `markdown`.
- `id` (String) The id at the platform. Give it or `type`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `markdown` (String) The text from which such a document begins. Empty: the one that comes with the platform. At most 262,144 characters.
- `type` (String) Which one it is, by its name. Give it or `id`.

## Import

By its `type` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_spec_template.x "<type>"
```
