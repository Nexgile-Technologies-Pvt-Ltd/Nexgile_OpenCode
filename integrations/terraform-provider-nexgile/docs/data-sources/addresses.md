---
page_title: "nexgile_addresses Data Source - nexgile"
subcategory: "Network"
description: |-
  The network addresses from which the organisation can be reached, as it is now.
---

# nexgile_addresses (Data Source)

The network addresses from which the organisation can be reached, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_addresses" "this" {}
```

## Schema

### Read-Only

- `anywhere` (List of String) Who may come from anywhere nevertheless.
- `ask` (String) Whom to ask when one is refused, in the words of the organisation.
- `details` (Any) What the platform says besides, and nobody can set.
- `entries` (List of Object) The addresses from which the organisation can be reached.
  - `range` (String) An address or a range, such as `192.0.2.0/24`.
  - `name` (String) What it is, such as an office.
  - `for_whom` (List of String) Who may come from one of these addresses alone.
- `id` (String) The id at the platform.
- `mode` (String) `off`, `watch`, which only writes down who would have been refused, or `on`.
- `organization_id` (String) The id of the organisation.
