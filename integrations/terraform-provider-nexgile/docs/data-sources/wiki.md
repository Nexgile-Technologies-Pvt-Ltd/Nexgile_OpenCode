---
page_title: "nexgile_wiki Data Source - nexgile"
subcategory: "Git"
description: |-
  What all wikis of repositories together may cost, as it is now.
---

# nexgile_wiki (Data Source)

What all wikis of repositories together may cost, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_wiki" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `is_automatic` (Boolean) Whether a repository that is connected gets its wiki by itself.
- `monthly_usd` (Number) The most that the model may cost in a month (UTC), in US dollars.
- `organization_id` (String) The id of the organisation.
