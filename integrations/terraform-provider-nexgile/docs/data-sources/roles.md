---
page_title: "nexgile_roles Data Source - nexgile"
subcategory: "People"
description: |-
  Roles that the organisation puts together itself: all that there are.
---

# nexgile_roles (Data Source)

Roles that the organisation puts together itself: all that there are, by their names. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_roles" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
