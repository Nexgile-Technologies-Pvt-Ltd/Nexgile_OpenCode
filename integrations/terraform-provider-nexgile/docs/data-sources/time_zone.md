---
page_title: "nexgile_time_zone Data Source - nexgile"
subcategory: "Organisation"
description: |-
  The time zone in which a day starts, also for budgets, as it is now.
---

# nexgile_time_zone (Data Source)

The time zone in which a day starts, also for budgets, as it is now, whoever made it. The token needs the scope `settings_general:read`.

## Example Usage

```terraform
data "nexgile_time_zone" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `time_zone` (String) The time zone in which a day starts, such as `Europe/Zurich`.
