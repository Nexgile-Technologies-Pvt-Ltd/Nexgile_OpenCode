---
page_title: "nexgile_approval_rule Data Source - nexgile"
subcategory: "Git"
description: |-
  When an agent may approve a pull request, as it is now.
---

# nexgile_approval_rule (Data Source)

When an agent may approve a pull request, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_approval_rule" "x" {
  id = "…"
}
```

## Schema

### Required

- `id` (String) The id at the platform.

### Read-Only

- `authors` (Set of String) Accounts of the Git server. Empty: every person who may write to the repository.
- `checks` (Set of String) Checks that must have passed, by their whole names.
- `details` (Any) What the platform says besides, and nobody can set.
- `max_lines` (Number) Lines that came and lines that went, together.
- `max_per_day` (Number) The most approvals in a day (UTC).
- `paths` (Set of String) Every changed file has to be one of these, also under the name that it had before.
- `repository_id` (String) The id of the repository.
- `state` (String) Whether the rule only says what it would do (`watch`), approves, or is off.
