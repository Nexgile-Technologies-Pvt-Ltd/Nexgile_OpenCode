---
page_title: "nexgile_knowledge_sources Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Libraries whose files are read: how often, who may see them, and how much they are trusted: all that there are.
---

# nexgile_knowledge_sources (Data Source)

Libraries whose files are read: how often, who may see them, and how much they are trusted: all that there are, by their names. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_knowledge_sources" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
