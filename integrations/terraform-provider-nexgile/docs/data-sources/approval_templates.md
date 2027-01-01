---
page_title: "nexgile_approval_templates Data Source - nexgile"
subcategory: "Rules"
description: |-
  Ready rules for who approves a specification: all that there are.
---

# nexgile_approval_templates (Data Source)

Ready rules for who approves a specification: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_approval_templates" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
