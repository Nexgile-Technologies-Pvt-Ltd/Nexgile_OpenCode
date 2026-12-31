---
page_title: "nexgile_approval_rules Data Source - nexgile"
subcategory: "Git"
description: |-
  When an agent may approve a pull request: all that there are.
---

# nexgile_approval_rules (Data Source)

When an agent may approve a pull request: all that there are, by their names. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_approval_rules" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
