---
page_title: "nexgile_plugin Data Source - nexgile"
subcategory: "Rules"
description: |-
  The plugins of the list: which ones everybody has, which ones are recommended, allowed or forbidden, as it is now.
---

# nexgile_plugin (Data Source)

The plugins of the list: which ones everybody has, which ones are recommended, allowed or forbidden, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_plugin" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `address` (String) The repository with the plugin. Left out: only its name is known, and then it can only be forbidden.
- `details` (Any) What the platform says besides, and nobody can set.
- `path` (String) The folder of the plugin in the repository. Left out: the repository itself.
- `ref` (String) The branch, the tag or the commit. Left out: the default branch.
- `standing` (String) `everybody`: every workspace has it. `recommended`: people see it first. `allowed`: people may install it. `forbidden`: it is used nowhere. Left out: it waits until somebody says it.
