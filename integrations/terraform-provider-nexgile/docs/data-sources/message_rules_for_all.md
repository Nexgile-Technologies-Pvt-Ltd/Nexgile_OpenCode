---
page_title: "nexgile_message_rules_for_all Data Source - nexgile"
subcategory: "Rules"
description: |-
  What holds for all rules for messages: whom to ask, and what everybody may read, as it is now.
---

# nexgile_message_rules_for_all (Data Source)

What holds for all rules for messages: whom to ask, and what everybody may read, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_message_rules_for_all" "this" {}
```

## Schema

### Read-Only

- `contact` (String) Whom somebody asks whose message was refused. Empty: the administrators.
- `details` (Any) What the platform says besides, and nobody can set.
- `exceptions` (Set of String) Names, addresses and numbers that everybody may read, such as `support@example.com`.
- `excerpts` (Boolean) Whether the record keeps some words around what was found.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
