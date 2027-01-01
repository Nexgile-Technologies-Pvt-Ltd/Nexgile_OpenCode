---
page_title: "nexgile_guests Resource - nexgile"
subcategory: "People"
description: |-
  Whether people from outside may be let in, from where, for how long, and what they may do.
---

# nexgile_guests (Resource)

Whether people from outside may be let in, from where, for how long, and what they may do.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_people:write`.

## Example Usage

```terraform
resource "nexgile_guests" "this" {
  enabled         = true
  allowed_domains = ["partner.example.com"]
  review_months   = 6
}
```

## Schema

### Optional

- `agent` (Boolean) Whether guests with a role in a project may ask the agent.
- `agent_answers` (Number) How many answers of the agent each guest gets in a month. From 1 to 10,000.
- `allow_with_sso` (Boolean) Whether guests may sign in with a code by email where members have to use the sign-in of the company.
- `allowed_domains` (Set of String) The mail domains from which guests may come. Empty: every one. At most 50.
- `enabled` (Boolean) Whether people from outside may be let in.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `review_months` (Number) After how many months the owners of a project are asked whether its guests are still right. 0: never. From 0 to 12.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_guests.x org
```
