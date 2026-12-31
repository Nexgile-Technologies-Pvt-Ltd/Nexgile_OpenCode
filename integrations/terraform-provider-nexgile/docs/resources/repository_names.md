---
page_title: "nexgile_repository_names Resource - nexgile"
subcategory: "Git"
description: |-
  How new repositories are called.
---

# nexgile_repository_names (Resource)

How new repositories are called.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_git:write`.

## Example Usage

```terraform
resource "nexgile_repository_names" "this" {
  name_rule = "kebab"
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `name_rule`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `name_rule` (String) How new repositories are called: a ready rule such as `kebab`, or a pattern. Empty: any name. At most 200 characters.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_repository_names.x org
```
