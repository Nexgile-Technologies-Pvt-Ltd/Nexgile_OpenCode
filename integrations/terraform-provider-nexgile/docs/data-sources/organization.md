---
page_title: "nexgile_organization Data Source - nexgile"
subcategory: "Organisation"
description: |-
  The name and the address of the organisation, as it is now.
---

# nexgile_organization (Data Source)

The name and the address of the organisation, as it is now, whoever made it. The token needs the scope `settings_general:read`.

## Example Usage

```terraform
data "nexgile_organization" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `name` (String) The name of the organisation.
- `organization_id` (String) The id of the organisation.
- `slug` (String) The name in its address. Another one breaks the links of before.
