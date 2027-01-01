---
page_title: "nexgile_network_systems Data Source - nexgile"
subcategory: "Network"
description: |-
  For whom a system behind a relay is open: all that there are.
---

# nexgile_network_systems (Data Source)

For whom a system behind a relay is open: all that there are, by their names. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_network_systems" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
