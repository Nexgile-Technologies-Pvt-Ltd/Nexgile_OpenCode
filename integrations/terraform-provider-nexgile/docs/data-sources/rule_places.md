---
page_title: "nexgile_rule_places Data Source - nexgile"
subcategory: "Rules"
description: |-
  Where such a set holds: a repository, a group, a workspace and others: all that there are.
---

# nexgile_rule_places (Data Source)

Where such a set holds: a repository, a group, a workspace and others: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_rule_places" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
