---
page_title: "nexgile_message_rules Data Source - nexgile"
subcategory: "Rules"
description: |-
  What is looked for in messages, files and results before they go to a model: all that there are.
---

# nexgile_message_rules (Data Source)

What is looked for in messages, files and results before they go to a model: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_message_rules" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
