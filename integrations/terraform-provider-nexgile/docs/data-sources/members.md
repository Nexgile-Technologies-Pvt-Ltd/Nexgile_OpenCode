---
page_title: "nexgile_members Data Source - nexgile"
subcategory: "People"
description: |-
  The role of each member, the end of their time, and who approves in Studio or reads the audit log: all that there are.
---

# nexgile_members (Data Source)

The role of each member, the end of their time, and who approves in Studio or reads the audit log: all that there are, by their names. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_members" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `email`. A name that several have is left out.
