---
page_title: "nexgile_chat_room Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  What a channel of a chat program is for, and who may start a thread there.
---

# nexgile_chat_room (Resource)

What a channel of a chat program is for, and who may start a thread there. A channel stands here as soon as somebody writes to the agent there.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_chat_room" "shop" {
  name          = "shop"
  repository_id = data.nexgile_repository.shop.id
  who           = "editors"
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `repository_id`.
- `id` (String) The id at the platform. Give it or `name`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `name` (String) Which one it is, by its name. Give it or `id`.
- `people` (Set of String) With `people`: their ids. Such as `nexgile_member.x.user_id`. At most 200.
- `repository_id` (String) The id of the repository that a thread from this channel works in. Such as `data.nexgile_repository.x.id`.
- `shows` (Object) What the agent writes into the channel.
  - `reports` (Boolean, needed) Its reports.
  - `code` (Boolean, needed) Lines of code.
  - `cost` (Boolean, needed) What it cost.
  - `data` (Boolean) Answers about the sources of the organisation, with what everybody in the channel may see. Without it each goes to whoever asked, alone.
- `who` (String) Who may start a thread there: whoever has an account linked, editors, or some people. One of `linked`, `editors` or `people`.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_chat_room.x "<name>"
```
