---
page_title: "nexgile_message_rules_for_all Resource - nexgile"
subcategory: "Rules"
description: |-
  What holds for all rules for messages: whom to ask, and what everybody may read.
---

# nexgile_message_rules_for_all (Resource)

What holds for all rules for messages: whom to ask, and what everybody may read.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_message_rules_for_all" "this" {
  contact    = "the data protection officer"
  exceptions = ["acme.test", "support@acme.test"]
}
```

## Schema

### Optional

- `contact` (String) Whom somebody asks whose message was refused. Empty: the administrators. At most 200 characters.
- `exceptions` (Set of String) Names, addresses and numbers that everybody may read, such as `support@example.com`. At most 200.
- `excerpts` (Boolean) Whether the record keeps some words around what was found.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_message_rules_for_all.x org
```
