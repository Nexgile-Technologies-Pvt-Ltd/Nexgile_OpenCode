---
page_title: "nexgile_groups Data Source - nexgile"
subcategory: "People"
description: |-
  Groups of people: all that there are.
---

# nexgile_groups (Data Source)

Groups of people: all that there are, by their names. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_groups" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
