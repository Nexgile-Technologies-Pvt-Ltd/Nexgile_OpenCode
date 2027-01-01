---
page_title: "nexgile_invitation Data Source - nexgile"
subcategory: "People"
description: |-
  Who is invited, and with which role, as it is now.
---

# nexgile_invitation (Data Source)

Who is invited, and with which role, as it is now, whoever made it. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_invitation" "x" {
  email = "…"
}
```

## Schema

### Optional

- `email` (String) Which one it is, by its name. Give it or `id`.
- `id` (String) The id at the platform. Give it or `email`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `role` (String) The role that the person gets.
