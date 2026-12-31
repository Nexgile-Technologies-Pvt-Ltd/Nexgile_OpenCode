---
page_title: "nexgile_label_defaults Data Source - nexgile"
subcategory: "Rules"
description: |-
  What holds for a file without a label, as it is now.
---

# nexgile_label_defaults (Data Source)

What holds for a file without a label, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_label_defaults" "this" {}
```

## Schema

### Read-Only

- `default_rule` (String) What holds for a label without a rule.
- `details` (Any) What the platform says besides, and nobody can set.
- `every_confluence_label` (Boolean) Whether every label of a page in Confluence counts, and not only one that speaks of confidentiality.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
