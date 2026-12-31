---
page_title: "nexgile_comment_commands Data Source - nexgile"
subcategory: "Git"
description: |-
  Whether a comment on a pull request gives work to an agent, in which repository, and for whom it works: all that there are.
---

# nexgile_comment_commands (Data Source)

Whether a comment on a pull request gives work to an agent, in which repository, and for whom it works: all that there are, by their names. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_comment_commands" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `repository`. A name that several have is left out.
