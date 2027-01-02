---
page_title: "nexgile_plugin_marketplace Data Source - nexgile"
subcategory: "Rules"
description: |-
  Marketplaces of plugins, allowed or forbidden as a whole, as it is now.
---

# nexgile_plugin_marketplace (Data Source)

Marketplaces of plugins, allowed or forbidden as a whole, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_plugin_marketplace" "x" {
  address = "…"
}
```

## Schema

### Optional

- `address` (String) Which one it is, by its name. Give it or `id`.
- `id` (String) The id at the platform. Give it or `address`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `standing` (String) `allowed`: the plugins that were read are allowed, a later one waits. `forbidden`: nothing that comes from there is used. Left out: it waits until somebody says it.
