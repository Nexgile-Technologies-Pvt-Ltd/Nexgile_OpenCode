---
page_title: "nexgile_data_connections Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Databases that can be asked, and for whom they are open: all that there are.
---

# nexgile_data_connections (Data Source)

Databases that can be asked, and for whom they are open: all that there are, by their names. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_data_connections" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
