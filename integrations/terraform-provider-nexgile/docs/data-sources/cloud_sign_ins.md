---
page_title: "nexgile_cloud_sign_ins Data Source - nexgile"
subcategory: "Secrets"
description: |-
  For the work of which repositories, or under which sets of rules, commands sign in to a cloud account without a saved key: all that there are.
---

# nexgile_cloud_sign_ins (Data Source)

For the work of which repositories, or under which sets of rules, commands sign in to a cloud account without a saved key: all that there are, by their names. The token needs the scope `settings_secrets:read`.

## Example Usage

```terraform
data "nexgile_cloud_sign_ins" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
