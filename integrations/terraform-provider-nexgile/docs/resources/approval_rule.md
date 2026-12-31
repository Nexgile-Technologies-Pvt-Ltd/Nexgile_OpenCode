---
page_title: "nexgile_approval_rule Resource - nexgile"
subcategory: "Git"
description: |-
  When an agent may approve a pull request.
---

# nexgile_approval_rule (Resource)

When an agent may approve a pull request.

What the files leave out is what the platform takes then. The token needs the scope `settings_git:write` and `settings_protected:write`: the page asks people to sign in again for this.

## Example Usage

```terraform
data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

# Small changes of the documents are approved by themselves; first it only says which.
resource "nexgile_approval_rule" "documents" {
  repository_id = data.nexgile_repository.shop.id
  paths         = ["docs/**"]
  max_lines     = 50
  authors       = []
  checks        = []
  max_per_day   = 10
  state         = "watch"
}
```

## Schema

### Required

- `authors` (Set of String) Accounts of the Git server. Empty: every person who may write to the repository. At most 100.
- `checks` (Set of String) Checks that must have passed, by their whole names. At most 50.
- `max_lines` (Number) Lines that came and lines that went, together. From 1 to 500.
- `max_per_day` (Number) The most approvals in a day (UTC). From 1 to 100.
- `paths` (Set of String) Every changed file has to be one of these, also under the name that it had before. At most 50.
- `repository_id` (String) The id of the repository. Such as `data.nexgile_repository.x.id`. Another one makes a new one and deletes the old one.

### Optional

- `state` (String) Whether the rule only says what it would do (`watch`), approves, or is off. One of `watch`, `approve` or `off`. Left out: `"watch"`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_approval_rule.x "<id>"
```
