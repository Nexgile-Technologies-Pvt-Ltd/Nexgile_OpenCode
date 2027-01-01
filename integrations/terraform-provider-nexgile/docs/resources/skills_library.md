---
page_title: "nexgile_skills_library Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether a skill is looked at by a person before others can use it.
---

# nexgile_skills_library (Resource)

Whether a skill is looked at by a person before others can use it.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write` and `settings_protected:write`: the page asks people to sign in again for this.

## Example Usage

```terraform
resource "nexgile_skills_library" "this" {
  review_required = true
  scan_level      = "block-high"
}
```

## Schema

### Optional

- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `review_required` (Boolean) Whether a person looks at a skill before others can use it.
- `scan_level` (String) What happens with a skill in which the scan finds something serious: it is held back, or people are warned. One of `block-high` or `warn`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_skills_library.x org
```
