---
page_title: "nexgile_budget_raises Resource - nexgile"
subcategory: "Budgets and limits"
description: |-
  What people may add to their budget by themselves.
---

# nexgile_budget_raises (Resource)

What people may add to their budget by themselves.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_budgets:write`.

## Example Usage

```terraform
# A person may give themselves this much more, once in each period.
resource "nexgile_budget_raises" "this" {
  on         = true
  amount_usd = 20
}
```

## Schema

### Optional

- `amount_usd` (Number) How much, in US dollars. From 0 to 10,000,000.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `on` (Boolean) Whether people may add to their own budget once a week without asking.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_budget_raises.x org
```
