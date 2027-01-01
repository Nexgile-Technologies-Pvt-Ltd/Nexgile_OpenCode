---
page_title: "nexgile_personal_secrets Data Source - nexgile"
subcategory: "Secrets"
description: |-
  Whether people may have secrets of their own, for which names, and whose value counts when both have the name, as it is now.
---

# nexgile_personal_secrets (Data Source)

Whether people may have secrets of their own, for which names, and whose value counts when both have the name, as it is now, whoever made it. The token needs the scope `settings_secrets:read`.

## Example Usage

```terraform
data "nexgile_personal_secrets" "this" {}
```

## Schema

### Read-Only

- `allowed` (Boolean) Whether people may have secrets of their own.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `names` (Set of String) Only these names; `*` stands for any signs, `?` for one. Empty: every name.
- `organization_id` (String) The id of the organisation.
- `wins` (String) Whose value a command gets when a person and the organisation have the same name.
