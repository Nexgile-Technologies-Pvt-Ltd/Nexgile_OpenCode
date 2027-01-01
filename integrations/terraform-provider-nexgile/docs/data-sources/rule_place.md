---
page_title: "nexgile_rule_place Data Source - nexgile"
subcategory: "Rules"
description: |-
  Where such a set holds: a repository, a group, a workspace and others, as it is now.
---

# nexgile_rule_place (Data Source)

Where such a set holds: a repository, a group, a workspace and others, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_rule_place" "x" {
  id = "…"
}
```

## Schema

### Required

- `id` (String) The id at the platform.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `place` (String) What kind of place it is.
- `place_id` (String) The id of the place. Of a door its name, such as `chat`.
- `set_id` (String) The id of the set of rules.
- `workspace_id` (String) The id of the workspace, for a place inside one.
