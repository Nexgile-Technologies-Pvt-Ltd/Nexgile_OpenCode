---
page_title: "nexgile_chat_rooms Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  What a channel of a chat program is for, and who may start a thread there: all that there are.
---

# nexgile_chat_rooms (Data Source)

What a channel of a chat program is for, and who may start a thread there: all that there are, by their names. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_chat_rooms" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
