---
page_title: "nexgile_automations Data Source - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Automations of projects: all that there are.
---

# nexgile_automations (Data Source)

Automations of projects: all that there are, by their names. The token needs the scope `settings_workspaces:read`.

## Example Usage

```terraform
data "nexgile_automations" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
