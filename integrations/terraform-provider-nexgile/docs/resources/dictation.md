---
page_title: "nexgile_dictation Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Where spoken words become text.
---

# nexgile_dictation (Resource)

Where spoken words become text.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
# Speech is turned into text in the browser, and goes nowhere else.
resource "nexgile_dictation" "this" {
  place = {
    kind = "browser"
  }
}
```

## Schema

### Optional

- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `place` (Object) Where spoken words become text.
  - `kind` (String, needed) Wherever it is possible, at one connection only, or in the browser only. One of `any`, `connection` or `browser`.
  - `connection` (String) With `connection`: its short name. Only with `kind` = `connection`, and needed there.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_dictation.x org
```
