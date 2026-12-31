---
page_title: "nexgile_ai_connections Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Providers of AI models with their keys. A key can be written and never read: all that there are.
---

# nexgile_ai_connections (Data Source)

Providers of AI models with their keys. A key can be written and never read: all that there are, by their names. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_ai_connections" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `slug`. A name that several have is left out.
