---
page_title: "nexgile_standards Resource - nexgile"
subcategory: "Rules"
description: |-
  Whether specifications are compared with the standards of the organisation.
---

# nexgile_standards (Resource)

Whether specifications are compared with the standards of the organisation.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_standards" "this" {
  enabled        = true
  daily_cost_usd = 5
}
```

## Schema

### Optional

- `daily_cost_usd` (Number) What the comparison may cost in a day, in US dollars. From 0.1 to 1,000.
- `enabled` (Boolean) Whether specifications are compared with the standards of the organisation.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `kinds` (Set of String) Kinds of project that a standard can be for. At most 20.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_standards.x org
```
