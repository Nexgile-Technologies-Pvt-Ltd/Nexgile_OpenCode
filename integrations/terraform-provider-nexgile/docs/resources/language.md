---
page_title: "nexgile_language Resource - nexgile"
subcategory: "Organisation"
description: |-
  The language that the app starts in for people who chose none.
---

# nexgile_language (Resource)

The language that the app starts in for people who chose none.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_general:write`.

## Example Usage

```terraform
resource "nexgile_language" "this" {
  language = "de"
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `language`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `language` (String) The language for people who chose none. Empty: the one of their browser. One of `en`, `de`, `fr`, `es`, `pt-BR`, `it`, `ja`, `ko` or `zh-Hans`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_language.x org
```
