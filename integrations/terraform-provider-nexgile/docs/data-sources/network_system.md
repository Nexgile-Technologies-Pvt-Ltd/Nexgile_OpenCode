---
page_title: "nexgile_network_system Data Source - nexgile"
subcategory: "Network"
description: |-
  For whom a system behind a relay is open, as it is now.
---

# nexgile_network_system (Data Source)

For whom a system behind a relay is open, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_network_system" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `open_for` (String) For whom the system behind the relay is open.
- `repository_ids` (Set of String) With `some`: the ids of the repositories.
- `rule_set_ids` (Set of String) With `some`: the ids of the sets of rules that a workspace or one of its repositories has.
- `workspace_ids` (Set of String) With `some`: the ids of the workspaces.
