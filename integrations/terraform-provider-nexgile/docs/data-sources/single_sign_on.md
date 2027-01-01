---
page_title: "nexgile_single_sign_on Data Source - nexgile"
subcategory: "People"
description: |-
  The domains of the organisation and the identity provider at which people sign in, as it is now.
---

# nexgile_single_sign_on (Data Source)

The domains of the organisation and the identity provider at which people sign in, as it is now, whoever made it. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_single_sign_on" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
