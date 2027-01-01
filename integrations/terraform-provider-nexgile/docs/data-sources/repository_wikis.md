---
page_title: "nexgile_repository_wikis Data Source - nexgile"
subcategory: "Git"
description: |-
  The wiki of a repository: whether it is kept, how often, and for whom it is written: all that there are.
---

# nexgile_repository_wikis (Data Source)

The wiki of a repository: whether it is kept, how often, and for whom it is written: all that there are, by their names. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_repository_wikis" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `repository`. A name that several have is left out.
