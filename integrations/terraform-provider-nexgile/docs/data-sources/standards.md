---
page_title: "nexgile_standards Data Source - nexgile"
subcategory: "Rules"
description: |-
  Whether specifications are compared with the standards of the organisation, as it is now.
---

# nexgile_standards (Data Source)

Whether specifications are compared with the standards of the organisation, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_standards" "this" {}
```

## Schema

### Read-Only

- `daily_cost_usd` (Number) What the comparison may cost in a day, in US dollars.
- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether specifications are compared with the standards of the organisation.
- `id` (String) The id at the platform.
- `kinds` (Set of String) Kinds of project that a standard can be for.
- `organization_id` (String) The id of the organisation.
