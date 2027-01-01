---
page_title: "nexgile_security_project Resource - nexgile"
subcategory: "Rules"
description: |-
  Which projects of a scanner are read, and which repository each one is.
---

# nexgile_security_project (Resource)

Which projects of a scanner are read, and which repository each one is. The projects are what the scanner shows.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_security_project" "shop" {
  name  = "Shop"
  is_on = true
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `repository_id`.
- `id` (String) The id at the platform. Give it or `name`.
- `is_on` (Boolean) Whether the project is read.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `name` (String) Which one it is, by its name. Give it or `id`.
- `repository_id` (String) The id of the repository that it is. Such as `data.nexgile_repository.x.id`.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_security_project.x "<name>"
```
