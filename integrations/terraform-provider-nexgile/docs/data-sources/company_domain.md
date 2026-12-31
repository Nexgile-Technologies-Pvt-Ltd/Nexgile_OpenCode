---
page_title: "nexgile_company_domain Data Source - nexgile"
subcategory: "People"
description: |-
  With which role people of the company’s own domain come in, as it is now.
---

# nexgile_company_domain (Data Source)

With which role people of the company’s own domain come in, as it is now, whoever made it. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_company_domain" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `only_here` (Boolean) Whether people of the domain may only work in this organisation.
- `organization_id` (String) The id of the organisation.
- `role` (String) The role with which people of the company’s own domain come in. Left out: they have to be invited.
