---
page_title: "nexgile_dictation Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Where spoken words become text, as it is now.
---

# nexgile_dictation (Data Source)

Where spoken words become text, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_dictation" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `place` (Object) Where spoken words become text.
  - `kind` (String) Wherever it is possible, at one connection only, or in the browser only.
  - `connection` (String) With `connection`: its short name.
