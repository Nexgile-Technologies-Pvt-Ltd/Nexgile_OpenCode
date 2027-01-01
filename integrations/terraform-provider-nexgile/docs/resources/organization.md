---
page_title: "nexgile_organization Resource - nexgile"
subcategory: "Organisation"
description: |-
  The name and the address of the organisation.
---

# nexgile_organization (Resource)

The name and the address of the organisation.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_general:write`.

## Example Usage

```terraform
resource "nexgile_organization" "this" {
  name = "Acme"
  slug = "acme-dev"
}
```

## Schema

### Optional

- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `name` (String) The name of the organisation. At most 80 characters.
- `slug` (String) The name in its address. Another one breaks the links of before.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_organization.x org
```
