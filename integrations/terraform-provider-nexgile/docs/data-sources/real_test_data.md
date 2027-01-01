---
page_title: "nexgile_real_test_data Data Source - nexgile"
subcategory: "Rules"
description: |-
  Whether tests may use real data, as it is now.
---

# nexgile_real_test_data (Data Source)

Whether tests may use real data, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_real_test_data" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether tests may use real data.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
