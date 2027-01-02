---
page_title: "nexgile_plugin_marketplaces Data Source - nexgile"
subcategory: "Rules"
description: |-
  Marketplaces of plugins, allowed or forbidden as a whole: all that there are.
---

# nexgile_plugin_marketplaces (Data Source)

Marketplaces of plugins, allowed or forbidden as a whole: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_plugin_marketplaces" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `address`. A name that several have is left out.
