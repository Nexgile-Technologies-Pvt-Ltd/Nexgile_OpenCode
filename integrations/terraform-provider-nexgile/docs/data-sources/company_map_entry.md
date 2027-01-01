---
page_title: "nexgile_company_map_entry Data Source - nexgile"
subcategory: "Company map"
description: |-
  The entries of the company map, as they stand in its files. What a token writes waits until a person approves it, as it is now.
---

# nexgile_company_map_entry (Data Source)

The entries of the company map, as they stand in its files. What a token writes waits until a person approves it, as it is now, whoever made it. The token needs the scope `company_map:read`.

## Example Usage

```terraform
data "nexgile_company_map_entry" "x" {
  id = "…"
}
```

## Schema

### Required

- `id` (String) The id at the platform.

### Read-Only

- `content` (Any) Everything that stands in the file of the entry, with its `id`: `yamldecode(file(…))` of a file that the map gave out.
- `details` (Any) What the platform says besides, and nobody can set.
- `kind` (String) What it is: a table (`object`), a number, a word and so on.
