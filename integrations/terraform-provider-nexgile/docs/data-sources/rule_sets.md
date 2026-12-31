---
page_title: "nexgile_rule_sets Data Source - nexgile"
subcategory: "Rules"
description: |-
  Sets of rules that differ from those of the organisation: all that there are.
---

# nexgile_rule_sets (Data Source)

Sets of rules that differ from those of the organisation: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_rule_sets" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
