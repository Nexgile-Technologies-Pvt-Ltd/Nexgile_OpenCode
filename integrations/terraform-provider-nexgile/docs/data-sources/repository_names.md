---
page_title: "nexgile_repository_names Data Source - nexgile"
subcategory: "Git"
description: |-
  How new repositories are called, as it is now.
---

# nexgile_repository_names (Data Source)

How new repositories are called, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_repository_names" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `name_rule` (String) How new repositories are called: a ready rule such as `kebab`, or a pattern. Empty: any name.
- `organization_id` (String) The id of the organisation.
