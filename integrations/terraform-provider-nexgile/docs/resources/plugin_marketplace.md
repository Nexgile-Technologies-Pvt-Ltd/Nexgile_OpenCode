---
page_title: "nexgile_plugin_marketplace Resource - nexgile"
subcategory: "Rules"
description: |-
  Marketplaces of plugins, allowed or forbidden as a whole.
---

# nexgile_plugin_marketplace (Resource)

Marketplaces of plugins, allowed or forbidden as a whole.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write` and `settings_protected:write`: the page asks people to sign in again for this.

## Example Usage

```terraform
# Its plugins come onto the list and wait for a person. `standing = "allowed"` comes with a later run, once they were read.
resource "nexgile_plugin_marketplace" "ours" {
  address = "https://github.com/acme/marketplace"
}

resource "nexgile_plugin_marketplace" "foreign" {
  address  = "https://github.com/fabrikam/marketplace"
  standing = "forbidden"
}
```

## Schema

### Required

- `address` (String) The repository that lists the plugins. At most 500 characters. Another one makes a new one and deletes the old one.

### Optional

- `standing` (String) `allowed`: the plugins that were read are allowed, a later one waits. `forbidden`: nothing that comes from there is used. Left out: it waits until somebody says it.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `address` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_plugin_marketplace.x "<address>"
```
