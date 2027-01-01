---
page_title: "nexgile_person_sources Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether agents use a system with the account of each person: all that there are.
---

# nexgile_person_sources (Data Source)

Whether agents use a system with the account of each person: all that there are, by their names. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_person_sources" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
