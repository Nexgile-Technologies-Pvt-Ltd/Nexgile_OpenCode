---
page_title: "nexgile_quality_entries Data Source - nexgile"
subcategory: "Rules"
description: |-
  Which quality targets are offered, and in which words: all that there are.
---

# nexgile_quality_entries (Data Source)

Which quality targets are offered, and in which words: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_quality_entries" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
