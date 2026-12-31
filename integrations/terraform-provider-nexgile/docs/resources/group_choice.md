---
page_title: "nexgile_group_choice Resource - nexgile"
subcategory: "Budgets and limits"
description: |-
  In which of their groups the use of a person counts.
---

# nexgile_group_choice (Resource)

In which of their groups the use of a person counts. It is there for people who are in several groups with a budget for each person.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_budgets:write`.

## Example Usage

```terraform
data "nexgile_member" "mia" {
  email = "mia@acme.test"
}

resource "nexgile_group" "team" {
  for_each = toset(["Sales", "Support"])
  name     = each.key
  people   = [data.nexgile_member.mia.id]
}

resource "nexgile_group_budget" "team" {
  for_each   = nexgile_group.team
  group_id   = each.value.id
  share      = "shared"
  period     = "month"
  amount_usd = 600
}

# Somebody who is in two groups with a budget: from which of the two their work is paid.
resource "nexgile_group_choice" "mia" {
  id       = data.nexgile_member.mia.id
  group_id = nexgile_group_budget.team["Support"].group_id
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `group_id`.
- `group_id` (String) The id of the group in which the use of the person counts. Empty: it follows from the budgets. Such as `nexgile_group.x.id`.
- `id` (String) The id at the platform. Give it or `name`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `name` (String) Which one it is, by its name. Give it or `id`.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_group_choice.x "<name>"
```
