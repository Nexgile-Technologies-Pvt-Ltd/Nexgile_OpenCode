---
page_title: "nexgile_reviews Data Source - nexgile"
subcategory: "Git"
description: |-
  Automatic review of the pull requests of a repository: all that there are.
---

# nexgile_reviews (Data Source)

Automatic review of the pull requests of a repository: all that there are, by their names. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_reviews" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `repository`. A name that several have is left out.
