---
page_title: "nexgile_secrets Data Source - nexgile"
subcategory: "Secrets"
description: |-
  Variables and secrets of all workspaces. Values can be written and never read: all that there are.
---

# nexgile_secrets (Data Source)

Variables and secrets of all workspaces. Values can be written and never read: all that there are, by their names. The token needs the scope `settings_secrets:read`.

## Example Usage

```terraform
data "nexgile_secrets" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
