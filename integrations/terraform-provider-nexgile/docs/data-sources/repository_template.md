---
page_title: "nexgile_repository_template Data Source - nexgile"
subcategory: "Git"
description: |-
  Repositories from which new ones are made, as it is now.
---

# nexgile_repository_template (Data Source)

Repositories from which new ones are made, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_repository_template" "x" {
  full_name = "…"
}
```

## Schema

### Optional

- `full_name` (String) Which one it is, by its name. Give it or `id`.
- `id` (String) The id at the platform. Give it or `full_name`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `installation_id` (String) The id of the Git connection.
- `purpose` (String) What a repository from it is for.
- `usable_by` (String) Who may make a repository from it.
