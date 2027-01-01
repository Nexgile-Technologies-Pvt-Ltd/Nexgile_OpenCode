---
page_title: "nexgile_git Resource - nexgile"
subcategory: "Git"
description: |-
  With whose name agents commit, and what they may read with the access of a person.
---

# nexgile_git (Resource)

With whose name agents commit, and what they may read with the access of a person.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_git:write`.

## Example Usage

```terraform
# Commits carry the name of the person who asked for them.
resource "nexgile_git" "this" {
  commits = {
    identity = "person"
    required = true
  }
  approve_own = false
}
```

## Schema

### Optional

- `agent_reads_person_access` (Boolean) Whether agents read only the repositories that the person may open at the Git server.
- `approve_own` (Boolean) Whether people may approve a pull request of their own here, or one that an agent opened for them.
- `commits` (Object) In whose name agents commit.
  - `identity` (String, needed) The bot, the bot with the person as a co-author, or the person. One of `bot`, `bot_with_person` or `person`.
  - `required` (Boolean) With `person`: no pull request in another name. Whoever has no account linked is asked for it first. Left out: `false`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `repositories` (Object) Which repositories a person sees.
  - `by` (String, needed) The ones of the list for everybody, or for each person what they may read at the Git server. One of `list` or `person`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_git.x org
```
