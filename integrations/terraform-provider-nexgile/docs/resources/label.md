---
page_title: "nexgile_label Resource - nexgile"
subcategory: "Rules"
description: |-
  Labels of files, and what agents may do with them.
---

# nexgile_label (Resource)

Labels of files, and what agents may do with them.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
# What a document with this label may be used for.
resource "nexgile_label" "internal" {
  name   = "Internal"
  origin = "own"
  rule   = "search_only"
  asks   = true
}
```

## Schema

### Required

- `name` (String) The name of the label. At most 200 characters.
- `origin` (String) Where it comes from: from here, or from the document system. One of `own`, `microsoft` or `confluence`. Another one makes a new one and deletes the old one.

### Optional

- `asks` (Boolean) Whether a person is asked before a text that rests on such a file is shown to a project. Left out: `false`.
- `connections` (Set of String) With `connections`: the ids of the AI connections that may read it, and `nexgile` for the model of the platform. Such as `nexgile_ai_connection.x.id`. At most 100. Left out: `[]`.
- `rule` (String) What agents may do with a file that has it. Empty: what holds for a file without a label. One of `no_copy`, `search_only`, `connections` or `allow`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_label.x "<name>"
```
