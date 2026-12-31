---
page_title: "nexgile_spec_terms Data Source - nexgile"
subcategory: "Rules"
description: |-
  The words of the organisation: what they mean, and which ones not to use: all that there are.
---

# nexgile_spec_terms (Data Source)

The words of the organisation: what they mean, and which ones not to use: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_spec_terms" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `term`. A name that several have is left out.
