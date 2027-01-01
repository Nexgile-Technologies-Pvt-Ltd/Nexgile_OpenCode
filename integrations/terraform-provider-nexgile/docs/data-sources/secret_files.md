---
page_title: "nexgile_secret_files Data Source - nexgile"
subcategory: "Rules"
description: |-
  Whether a file that holds a secret is refused, as it is now.
---

# nexgile_secret_files (Data Source)

Whether a file that holds a secret is refused, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_secret_files" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether a file that holds a secret is refused.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
