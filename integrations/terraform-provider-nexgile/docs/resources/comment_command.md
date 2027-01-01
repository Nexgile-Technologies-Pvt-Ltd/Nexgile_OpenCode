---
page_title: "nexgile_comment_command Resource - nexgile"
subcategory: "Git"
description: |-
  Whether a comment on a pull request gives work to an agent, in which repository, and for whom it works.
---

# nexgile_comment_command (Resource)

Whether a comment on a pull request gives work to an agent, in which repository, and for whom it works. Every connected repository has these settings from the start.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_git:write`.

## Example Usage

```terraform
resource "nexgile_comment_command" "shop" {
  repository = "acme/shop-demo"
  is_on      = true
  budget_usd = 2.5
}
```

## Schema

### Optional

- `acts_for` (String) The id of the person for whom a command works whose writer has no account here. Empty: such a command starts nothing. Such as `nexgile_member.x.user_id`.
- `budget_usd` (Number) What one command may cost, in US dollars. Empty: what every thread from outside gets. From 0.01 to 100,000.
- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `acts_for` and `budget_usd`.
- `id` (String) The id at the platform. Give it or `repository`.
- `is_on` (Boolean) Whether a comment on a pull request of this repository gives work to an agent.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `repository` (String) Which one it is, by its name. Give it or `id`.

## Import

By its `repository` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_comment_command.x "<repository>"
```
