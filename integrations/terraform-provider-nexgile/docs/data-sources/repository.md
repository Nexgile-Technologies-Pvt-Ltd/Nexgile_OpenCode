---
page_title: "nexgile_repository Data Source - nexgile"
subcategory: "Git"
description: |-
  The repositories that the connected Git servers show, as it is now.
---

# nexgile_repository (Data Source)

The repositories that the connected Git servers show, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_repository" "x" {
  full_name = "…"
}
```

## Schema

### Optional

- `full_name` (String) Which one it is, by its name. Give it or `id`.
- `id` (String) The id at the platform. Give it or `full_name`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `host` (String) The host of the Git server.
