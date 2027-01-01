---
page_title: "nexgile_knowledge_connections Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Document systems and trackers that are read. A key can be written and never read: all that there are.
---

# nexgile_knowledge_connections (Data Source)

Document systems and trackers that are read. A key can be written and never read: all that there are, by their names. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_knowledge_connections" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
