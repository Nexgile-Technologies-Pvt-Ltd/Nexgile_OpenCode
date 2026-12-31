---
page_title: "nexgile_ticket_starts Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether a ticket starts a thread, for whom and in which repository: all that there are.
---

# nexgile_ticket_starts (Data Source)

Whether a ticket starts a thread, for whom and in which repository: all that there are, by their names. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_ticket_starts" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
