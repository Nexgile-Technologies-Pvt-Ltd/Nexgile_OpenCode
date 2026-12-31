---
page_title: "nexgile_invitations Data Source - nexgile"
subcategory: "People"
description: |-
  Who is invited, and with which role: all that there are.
---

# nexgile_invitations (Data Source)

Who is invited, and with which role: all that there are, by their names. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_invitations" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `email`. A name that several have is left out.
