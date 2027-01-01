---
page_title: "nexgile_published_pages Data Source - nexgile"
subcategory: "Network"
description: |-
  How far people may publish what was made in a workspace, for how long, and whether a published page may ask a model, as it is now.
---

# nexgile_published_pages (Data Source)

How far people may publish what was made in a workspace, for how long, and whether a published page may ask a model, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_published_pages" "this" {}
```

## Schema

### Read-Only

- `asks_model` (Boolean) Whether a published page may ask a model with the budget of whoever published it.
- `days` (Number) After how many days a published page ends at the latest.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `reach` (String) How far people may publish a page that was made in a workspace.
