---
page_title: "nexgile_accept_one_by_one Data Source - nexgile"
subcategory: "Rules"
description: |-
  Whether suggestions are accepted one by one only, as it is now.
---

# nexgile_accept_one_by_one (Data Source)

Whether suggestions are accepted one by one only, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_accept_one_by_one" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether suggestions are accepted one by one only.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
