---
page_title: "nexgile_git_sign_ins Data Source - nexgile"
subcategory: "Git"
description: |-
  The apps with which people sign in to a Git server of their own: all that there are.
---

# nexgile_git_sign_ins (Data Source)

The apps with which people sign in to a Git server of their own: all that there are, by their names. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_git_sign_ins" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `base_url`. A name that several have is left out.
