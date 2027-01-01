---
page_title: "nexgile_plugins Data Source - nexgile"
subcategory: "Rules"
description: |-
  The plugins of the list: which ones everybody has, which ones are recommended, allowed or forbidden: all that there are.
---

# nexgile_plugins (Data Source)

The plugins of the list: which ones everybody has, which ones are recommended, allowed or forbidden: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_plugins" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
