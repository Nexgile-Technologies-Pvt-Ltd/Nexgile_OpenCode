---
page_title: "nexgile_machine_pool Data Source - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Who may use which of the organisation’s own machines, as it is now.
---

# nexgile_machine_pool (Data Source)

Who may use which of the organisation’s own machines, as it is now, whoever made it. The token needs the scope `settings_workspaces:read`.

## Example Usage

```terraform
data "nexgile_machine_pool" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `only_here` (Boolean) Whether work that may use it runs nowhere else.
- `repository_ids` (Set of String) With `listed`: the ids of the repositories.
- `used_by` (String) Whether people ask for it, a list may use it, or everybody.
- `user_ids` (Set of String) With `listed`: the ids of the people.
- `when_full` (String) Whether work waits when it is full, or runs in the cloud.
