---
page_title: "nexgile_labels Data Source - nexgile"
subcategory: "Rules"
description: |-
  Labels of files, and what agents may do with them: all that there are.
---

# nexgile_labels (Data Source)

Labels of files, and what agents may do with them: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_labels" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
