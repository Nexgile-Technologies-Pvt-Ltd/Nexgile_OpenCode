---
page_title: "nexgile_incident_agents Data Source - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Which agent looks into an incident, in which repositories, and where it reports: all that there are.
---

# nexgile_incident_agents (Data Source)

Which agent looks into an incident, in which repositories, and where it reports: all that there are, by their names. The token needs the scope `settings_workspaces:read`.

## Example Usage

```terraform
data "nexgile_incident_agents" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
