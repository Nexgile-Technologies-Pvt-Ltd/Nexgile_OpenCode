---
page_title: "nexgile_budget Resource - nexgile"
subcategory: "Budgets and limits"
description: |-
  Budgets of the organisation and of single people.
---

# nexgile_budget (Resource)

Budgets of the organisation and of single people.

What the files leave out is what the platform takes then. The token needs the scope `settings_budgets:write`.

## Example Usage

```terraform
resource "nexgile_budget" "all" {
  scope        = "organization"
  period       = "week"
  amount_usd   = 2000
  warn_percent = 75
}

data "nexgile_member" "mia" {
  email = "mia@acme.test"
}

resource "nexgile_budget" "mia" {
  scope      = "person"
  user_id    = data.nexgile_member.mia.id
  period     = "month"
  amount_usd = 150
}
```

## Schema

### Required

- `period` (String) How long the amount lasts; then it begins again. One of `day`, `week` or `month`.
- `scope` (String) What everybody spends together, each person, or one person. One of `organization`, `each_person` or `person`. Another one makes a new one and deletes the old one.

### Optional

- `amount_usd` (Number) How much, in US dollars. Empty, for one person: no limit. From 0 to 10,000,000.
- `user_id` (String) With `person`: the id of the person. Such as `nexgile_member.x.user_id`. Another one makes a new one and deletes the old one.
- `warn_percent` (Number) From how many percent on people are warned. From 1 to 100. Left out: `80`.
- `work` (String) For which kind of work. One of `all`, `chat`, `thread`, `automation`, `cloud_run`, `review`, `scan`, `specs`, `studio`, `transcription`, `talk`, `typing` or `other`. Left out: `"all"`. Another one makes a new one and deletes the old one.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_budget.x "<id>"
```
