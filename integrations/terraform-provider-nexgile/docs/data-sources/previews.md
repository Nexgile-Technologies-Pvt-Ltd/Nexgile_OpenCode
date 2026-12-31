---
page_title: "nexgile_previews Data Source - nexgile"
subcategory: "Network"
description: |-
  How far people may share an app that runs in a workspace, as it is now.
---

# nexgile_previews (Data Source)

How far people may share an app that runs in a workspace, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_previews" "this" {}
```

## Schema

### Read-Only

- `days` (Number) After how many days a shared address ends at the latest.
- `details` (Any) What the platform says besides, and nobody can set.
- `editors` (String) How far its editors may share it.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `owners` (String) How far the owner of a workspace may share an app that runs there.
