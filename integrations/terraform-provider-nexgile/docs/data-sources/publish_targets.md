---
page_title: "nexgile_publish_targets Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Places outside where specifications are published: all that there are.
---

# nexgile_publish_targets (Data Source)

Places outside where specifications are published: all that there are, by their names. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_publish_targets" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
