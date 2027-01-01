---
page_title: "nexgile_security_project Data Source - nexgile"
subcategory: "Rules"
description: |-
  Which projects of a scanner are read, and which repository each one is, as it is now.
---

# nexgile_security_project (Data Source)

Which projects of a scanner are read, and which repository each one is, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_security_project" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `is_on` (Boolean) Whether the project is read.
- `repository_id` (String) The id of the repository that it is.
