---
page_title: "nexgile_git_connections Data Source - nexgile"
subcategory: "Git"
description: |-
  Git servers that are connected with an access token or through a relay: all that there are.
---

# nexgile_git_connections (Data Source)

Git servers that are connected with an access token or through a relay: all that there are, by their names. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_git_connections" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `label`. A name that several have is left out.
