---
page_title: "nexgile_security_source Data Source - nexgile"
subcategory: "Rules"
description: |-
  Scanners whose findings are read. A key can be written and never read, as it is now.
---

# nexgile_security_source (Data Source)

Scanners whose findings are read. A key can be written and never read, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_security_source" "x" {
  id = "…"
}
```

## Schema

### Required

- `id` (String) The id at the platform.

### Read-Only

- `account` (String) The organisation there.
- `address` (String) Its address, for one that has its own.
- `details` (Any) What the platform says besides, and nobody can set.
- `is_paused` (Boolean) Whether it is paused.
- `kind` (String) Which scanner it is.
- `result` (String) What the results of a pipeline are called.
- `takes_new` (Boolean) Whether projects that appear there later are read too.
- `writes_back` (Boolean) Whether what is said here is written there, and the other way round.
