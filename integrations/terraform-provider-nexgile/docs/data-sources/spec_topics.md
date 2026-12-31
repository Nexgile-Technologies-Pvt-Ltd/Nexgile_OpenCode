---
page_title: "nexgile_spec_topics Data Source - nexgile"
subcategory: "Rules"
description: |-
  What else every project is asked about: all that there are.
---

# nexgile_spec_topics (Data Source)

What else every project is asked about: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_spec_topics" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
