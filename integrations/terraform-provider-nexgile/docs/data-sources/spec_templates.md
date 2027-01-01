---
page_title: "nexgile_spec_templates Data Source - nexgile"
subcategory: "Rules"
description: |-
  The texts from which specifications and other documents begin: all that there are.
---

# nexgile_spec_templates (Data Source)

The texts from which specifications and other documents begin: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_spec_templates" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `type`. A name that several have is left out.
