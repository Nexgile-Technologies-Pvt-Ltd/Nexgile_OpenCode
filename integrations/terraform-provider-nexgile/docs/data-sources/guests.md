---
page_title: "nexgile_guests Data Source - nexgile"
subcategory: "People"
description: |-
  Whether people from outside may be let in, from where, for how long, and what they may do, as it is now.
---

# nexgile_guests (Data Source)

Whether people from outside may be let in, from where, for how long, and what they may do, as it is now, whoever made it. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_guests" "this" {}
```

## Schema

### Read-Only

- `agent` (Boolean) Whether guests with a role in a project may ask the agent.
- `agent_answers` (Number) How many answers of the agent each guest gets in a month.
- `allow_with_sso` (Boolean) Whether guests may sign in with a code by email where members have to use the sign-in of the company.
- `allowed_domains` (Set of String) The mail domains from which guests may come. Empty: every one.
- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether people from outside may be let in.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `review_months` (Number) After how many months the owners of a project are asked whether its guests are still right. 0: never.
