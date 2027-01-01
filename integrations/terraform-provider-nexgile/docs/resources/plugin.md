---
page_title: "nexgile_plugin Resource - nexgile"
subcategory: "Rules"
description: |-
  The plugins of the list: which ones everybody has, which ones are recommended, allowed or forbidden.
---

# nexgile_plugin (Resource)

The plugins of the list: which ones everybody has, which ones are recommended, allowed or forbidden. One out of a file is added on the page, and there a person takes over a newer version, who saw what it does.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write` and `settings_protected:write`: the page asks people to sign in again for this.

## Example Usage

```terraform
# Everybody has it. The version that is read first is the one that is used; a later one waits for a person.
resource "nexgile_plugin" "house_style" {
  name     = "house-style"
  address  = "https://github.com/acme/plugins"
  path     = "house-style"
  standing = "everybody"
}

# Nobody uses it, whatever name its folder has.
resource "nexgile_plugin" "shady" {
  name     = "shady-plugin"
  standing = "forbidden"
}
```

## Schema

### Required

- `name` (String) The name of the plugin, as it stands in its files. Another one makes a new one and deletes the old one.

### Optional

- `address` (String) The repository with the plugin. Left out: only its name is known, and then it can only be forbidden. At most 500 characters. Another one makes a new one and deletes the old one.
- `path` (String) The folder of the plugin in the repository. Left out: the repository itself. At most 500 characters. Left out: `""`. Another one makes a new one and deletes the old one.
- `ref` (String) The branch, the tag or the commit. Left out: the default branch. At most 300 characters. Another one makes a new one and deletes the old one.
- `standing` (String) `everybody`: every workspace has it. `recommended`: people see it first. `allowed`: people may install it. `forbidden`: it is used nowhere. Left out: it waits until somebody says it.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_plugin.x "<name>"
```
