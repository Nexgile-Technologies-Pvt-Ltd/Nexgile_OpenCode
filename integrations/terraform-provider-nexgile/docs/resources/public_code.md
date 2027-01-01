---
page_title: "nexgile_public_code Resource - nexgile"
subcategory: "Rules"
description: |-
  What happens when new code is like public code, by the kind of its licence, and whose code may be used.
---

# nexgile_public_code (Resource)

What happens when new code is like public code, by the kind of its licence, and whose code may be used.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_public_code" "this" {
  is_on = true
  rules = {
    permissive = "nothing"
    weak       = "note"
    strong     = "rewrite"
    unknown    = "rewrite"
  }
  allowed = ["acme-kit"]
}
```

## Schema

### Optional

- `allowed` (Set of String) Projects whose code may be used, such as `acme/library`. At most 200.
- `is_on` (Boolean) Whether new code is compared with public code.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `rules` (Object) What happens, by the licence of the public code.
  - `permissive` (String, needed) What happens when new code is like code under a permissive licence. One of `nothing`, `note` or `rewrite`.
  - `weak` (String, needed) What happens when new code is like code under a licence with weak copyleft. One of `nothing`, `note` or `rewrite`.
  - `strong` (String, needed) What happens when new code is like code under a licence with strong copyleft. One of `nothing`, `note` or `rewrite`.
  - `unknown` (String, needed) What happens when new code is like code under an unknown licence, or none. One of `nothing`, `note` or `rewrite`.
- `waits_for_check` (Boolean) Whether a pull request waits when the comparison gives no answer.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_public_code.x org
```
