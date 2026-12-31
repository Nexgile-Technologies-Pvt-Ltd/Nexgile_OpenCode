---
page_title: "nexgile_spec_template Data Source - nexgile"
subcategory: "Rules"
description: |-
  The texts from which specifications and other documents begin, as it is now.
---

# nexgile_spec_template (Data Source)

The texts from which specifications and other documents begin, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_spec_template" "x" {
  type = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `type`.
- `type` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `markdown` (String) The text from which such a document begins. Empty: the one that comes with the platform.
