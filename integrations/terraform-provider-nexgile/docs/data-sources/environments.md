---
page_title: "nexgile_environments Data Source - nexgile"
subcategory: "Workspaces and automations"
description: |-
  What is made ready for the workspaces of a repository: all that there are.
---

# nexgile_environments (Data Source)

What is made ready for the workspaces of a repository: all that there are, by their names. The token needs the scope `settings_workspaces:read`.

## Example Usage

```terraform
data "nexgile_environments" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
