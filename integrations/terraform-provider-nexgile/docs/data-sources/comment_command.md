---
page_title: "nexgile_comment_command Data Source - nexgile"
subcategory: "Git"
description: |-
  Whether a comment on a pull request gives work to an agent, in which repository, and for whom it works, as it is now.
---

# nexgile_comment_command (Data Source)

Whether a comment on a pull request gives work to an agent, in which repository, and for whom it works, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_comment_command" "x" {
  repository = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `repository`.
- `repository` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `acts_for` (String) The id of the person for whom a command works whose writer has no account here. Empty: such a command starts nothing.
- `budget_usd` (Number) What one command may cost, in US dollars. Empty: what every thread from outside gets.
- `details` (Any) What the platform says besides, and nobody can set.
- `is_on` (Boolean) Whether a comment on a pull request of this repository gives work to an agent.
