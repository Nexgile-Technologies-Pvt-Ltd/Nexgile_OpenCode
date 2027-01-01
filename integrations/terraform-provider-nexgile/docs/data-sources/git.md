---
page_title: "nexgile_git Data Source - nexgile"
subcategory: "Git"
description: |-
  With whose name agents commit, and what they may read with the access of a person, as it is now.
---

# nexgile_git (Data Source)

With whose name agents commit, and what they may read with the access of a person, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_git" "this" {}
```

## Schema

### Read-Only

- `agent_reads_person_access` (Boolean) Whether agents read only the repositories that the person may open at the Git server.
- `approve_own` (Boolean) Whether people may approve a pull request of their own here, or one that an agent opened for them.
- `commits` (Object) In whose name agents commit.
  - `identity` (String) The bot, the bot with the person as a co-author, or the person.
  - `required` (Boolean) With `person`: no pull request in another name. Whoever has no account linked is asked for it first.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `repositories` (Object) Which repositories a person sees.
  - `by` (String) The ones of the list for everybody, or for each person what they may read at the Git server.
