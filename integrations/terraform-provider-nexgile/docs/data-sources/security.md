---
page_title: "nexgile_security Data Source - nexgile"
subcategory: "Rules"
description: |-
  How findings in the code are repaired by agents, as it is now.
---

# nexgile_security (Data Source)

How findings in the code are repaired by agents, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_security" "this" {}
```

## Schema

### Read-Only

- `accept_needs_admin` (Boolean) Whether only owners and administrators say that a finding is accepted.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `repairs_at_once` (Number) How many pull requests of repairs may be open at once.
- `tell_from` (String) From which severity on they get a message for a new one.
