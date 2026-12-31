---
page_title: "nexgile_repository_templates Data Source - nexgile"
subcategory: "Git"
description: |-
  Repositories from which new ones are made: all that there are.
---

# nexgile_repository_templates (Data Source)

Repositories from which new ones are made: all that there are, by their names. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_repository_templates" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `full_name`. A name that several have is left out.
