---
page_title: "nexgile_role_holder Data Source - nexgile"
subcategory: "People"
description: |-
  Who has such a role: a person, a group, a group of the directory or a service token, as it is now.
---

# nexgile_role_holder (Data Source)

Who has such a role: a person, a group, a group of the directory or a service token, as it is now, whoever made it. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_role_holder" "x" {
  id = "…"
}
```

## Schema

### Required

- `id` (String) The id at the platform.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `holder` (String) What has the role.
- `holder_id` (String) The id of the person, the group, the group of the directory or the service token.
- `role_id` (String) The id of the own role.
