---
page_title: "nexgile_company_domain Resource - nexgile"
subcategory: "People"
description: |-
  With which role people of the company’s own domain come in.
---

# nexgile_company_domain (Resource)

With which role people of the company’s own domain come in.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_people:write` and `settings_protected:write`: the page asks people to sign in again for this.

## Example Usage

```terraform
# Whoever signs in with an address of the company comes in with this role.
resource "nexgile_company_domain" "this" {
  role = "viewer"
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `role`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `only_here` (Boolean) Whether people of the domain may only work in this organisation.
- `role` (String) The role with which people of the company’s own domain come in. Left out: they have to be invited. One of `editor` or `viewer`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_company_domain.x org
```
