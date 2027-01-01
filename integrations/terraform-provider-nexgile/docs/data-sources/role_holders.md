---
page_title: "nexgile_role_holders Data Source - nexgile"
subcategory: "People"
description: |-
  Who has such a role: a person, a group, a group of the directory or a service token: all that there are.
---

# nexgile_role_holders (Data Source)

Who has such a role: a person, a group, a group of the directory or a service token: all that there are, by their names. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_role_holders" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
