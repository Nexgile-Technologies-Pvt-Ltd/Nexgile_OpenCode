---
page_title: "nexgile_role Data Source - nexgile"
subcategory: "People"
description: |-
  Roles that the organisation puts together itself, as it is now.
---

# nexgile_role (Data Source)

Roles that the organisation puts together itself, as it is now, whoever made it. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_role" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `description` (String) What it is for, in a sentence.
- `details` (Any) What the platform says besides, and nobody can set.
- `made_from` (String) The role from which it was made: a built-in one, or the id of another own role.
- `rights` (Set of String) What whoever has the role may do. An own role only adds rights to the one that a person has.
