---
page_title: "nexgile_company_map_entries Data Source - nexgile"
subcategory: "Company map"
description: |-
  The entries of the company map, as they stand in its files. What a token writes waits until a person approves it: all that there are.
---

# nexgile_company_map_entries (Data Source)

The entries of the company map, as they stand in its files. What a token writes waits until a person approves it: all that there are, by their names. The token needs the scope `company_map:read`.

## Example Usage

```terraform
data "nexgile_company_map_entries" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
