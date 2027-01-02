---
page_title: "nexgile_group_budget Resource - nexgile"
subcategory: "Budgets and limits"
description: |-
  Budgets of groups.
---

# nexgile_group_budget (Resource)

Budgets of groups.

What the files leave out is what the platform takes then. The token needs the scope `settings_budgets:write`.

## Example Usage

```terraform
resource "nexgile_group" "sales" {
  name = "Sales"
}

resource "nexgile_group_budget" "sales" {
  group_id   = nexgile_group.sales.id
  share      = "shared"
  period     = "month"
  amount_usd = 600
}
```

## Schema

### Required

- `amount_usd` (Number) How much, in US dollars. From 0 to 10,000,000.
- `group_id` (String) The id of the group. Such as `nexgile_group.x.id`. Another one makes a new one and deletes the old one.
- `period` (String) How long the amount lasts; then it begins again. One of `day`, `week` or `month`.
- `share` (String) One amount that the people of the group share, or one for each of them. One of `shared` or `each`. Another one makes a new one and deletes the old one.

### Optional

- `owner_id` (String) The id of the person who looks after it and is asked first when somebody needs more. Such as `nexgile_member.x.user_id`.
- `warn_percent` (Number) From how many percent on people are warned. From 1 to 100. Left out: `80`.
- `work` (String) For which kind of work. One of `all`, `chat`, `thread`, `automation`, `cloud_run`, `review`, `scan`, `specs`, `studio`, `transcription`, `talk`, `typing` or `other`. Left out: `"all"`. Another one makes a new one and deletes the old one.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_group_budget.x "<id>"
```
