---
page_title: "nexgile_language Data Source - nexgile"
subcategory: "Organisation"
description: |-
  The language that the app starts in for people who chose none, as it is now.
---

# nexgile_language (Data Source)

The language that the app starts in for people who chose none, as it is now, whoever made it. The token needs the scope `settings_general:read`.

## Example Usage

```terraform
data "nexgile_language" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `language` (String) The language for people who chose none. Empty: the one of their browser.
- `organization_id` (String) The id of the organisation.
