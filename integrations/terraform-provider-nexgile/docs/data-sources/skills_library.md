---
page_title: "nexgile_skills_library Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether a skill is looked at by a person before others can use it, as it is now.
---

# nexgile_skills_library (Data Source)

Whether a skill is looked at by a person before others can use it, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_skills_library" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `review_required` (Boolean) Whether a person looks at a skill before others can use it.
- `scan_level` (String) What happens with a skill in which the scan finds something serious: it is held back, or people are warned.
