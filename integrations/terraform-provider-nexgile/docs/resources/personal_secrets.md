---
page_title: "nexgile_personal_secrets Resource - nexgile"
subcategory: "Secrets"
description: |-
  Whether people may have secrets of their own, for which names, and whose value counts when both have the name.
---

# nexgile_personal_secrets (Resource)

Whether people may have secrets of their own, for which names, and whose value counts when both have the name.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_secrets:write`.

## Example Usage

```terraform
# People may keep passwords of their own under these names, and the value of the organisation counts where both have one
resource "nexgile_personal_secrets" "this" {
  allowed = true
  names   = ["DEV_*", "MY_*"]
  wins    = "organization"
}
```

## Schema

### Optional

- `allowed` (Boolean) Whether people may have secrets of their own.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `names` (Set of String) Only these names; `*` stands for any signs, `?` for one. Empty: every name. At most 50.
- `wins` (String) Whose value a command gets when a person and the organisation have the same name. One of `person` or `organization`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_personal_secrets.x org
```
