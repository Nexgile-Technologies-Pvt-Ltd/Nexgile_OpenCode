---
page_title: "nexgile_machine_pools Data Source - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Who may use which of the organisation’s own machines: all that there are.
---

# nexgile_machine_pools (Data Source)

Who may use which of the organisation’s own machines: all that there are, by their names. The token needs the scope `settings_workspaces:read`.

## Example Usage

```terraform
data "nexgile_machine_pools" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
